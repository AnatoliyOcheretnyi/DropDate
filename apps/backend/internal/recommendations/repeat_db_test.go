package recommendations

import (
	"context"
	"database/sql"
	"reflect"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

// repeatRows renders a table without the timestamps a second run may move.
func repeatRows(t *testing.T, db *sql.DB, table string) (out string) {
	t.Helper()
	if err := db.QueryRow(`select coalesce(string_agg(j, E'\n' order by j), '') from (select (to_jsonb(x) - 'updated_at')::text j from ` + table + ` x) s`).Scan(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func repeatUser(t *testing.T, db *sql.DB) (id string) {
	t.Helper()
	if err := db.QueryRow(`insert into users(email,password_hash) values('a@example.test','x') returning id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestRepeatFeedback(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := NewService(nil, nil, db, nil)
	u := repeatUser(t, db)
	for _, action := range []string{"liked", "disliked", "none"} {
		write := func() error { return s.SetFeedback(ctx, u, 1, "movie", "Фільм", action) }
		if err := write(); err != nil {
			t.Fatal(err)
		}
		once := repeatRows(t, db, "rec_feedback")
		if err := write(); err != nil {
			t.Fatalf("%s: second run: %v", action, err)
		}
		if got := repeatRows(t, db, "rec_feedback"); got != once {
			t.Fatalf("%s: rows changed:\n%s\n---\n%s", action, once, got)
		}
	}
}

func seedDaily(t *testing.T, db *sql.DB, userID, date string, tmdbID int) {
	t.Helper()
	if _, err := db.Exec(`insert into daily_recommendations(user_id,pick_date,tmdb_id,media_type,title) values($1,$2,$3,'movie','Фільм')`, userID, date, tmdbID); err != nil {
		t.Fatal(err)
	}
}

func TestRepeatDailyActionOnTheSameDay(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := NewService(nil, nil, db, nil)
	s.now = func() time.Time { return time.Date(2026, 5, 1, 12, 0, 0, 0, time.UTC) }
	u := repeatUser(t, db)
	seedDaily(t, db, u, "2026-05-01", 1)

	for _, action := range []string{"none", "saved", "disliked"} {
		first, err := s.SetDailyAction(ctx, u, "2026-05-01", action, true)
		if err != nil {
			t.Fatal(err)
		}
		once := repeatRows(t, db, "daily_recommendations")
		second, err := s.SetDailyAction(ctx, u, "2026-05-01", action, true)
		if err != nil {
			t.Fatalf("%s: second run: %v", action, err)
		}
		if got := repeatRows(t, db, "daily_recommendations"); got != once || !reflect.DeepEqual(first, second) {
			t.Fatalf("%s: changed:\n%s\n---\n%s", action, once, got)
		}
	}
}

// Why POST /recommendations/daily must not be sent twice: the server replaces a
// stale date with today's, so a repeat after midnight UTC marks the next pick.
func TestRepeatDailyActionAcrossMidnightMarksTheNextPick(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := NewService(nil, nil, db, nil)
	now := time.Date(2026, 5, 1, 23, 59, 50, 0, time.UTC)
	s.now = func() time.Time { return now }
	u := repeatUser(t, db)
	seedDaily(t, db, u, "2026-05-01", 1)
	seedDaily(t, db, u, "2026-05-02", 2)

	nextAction := func() (action string) {
		t.Helper()
		if err := db.QueryRow(`select action from daily_recommendations where user_id=$1 and pick_date='2026-05-02'`, u).Scan(&action); err != nil {
			t.Fatal(err)
		}
		return action
	}
	if _, err := s.SetDailyAction(ctx, u, "2026-05-01", "disliked", true); err != nil {
		t.Fatal(err)
	}
	if got := nextAction(); got != "none" {
		t.Fatalf("after one run the next pick is %q", got)
	}
	now = now.Add(time.Minute)
	if _, err := s.SetDailyAction(ctx, u, "2026-05-01", "disliked", true); err != nil {
		t.Fatal(err)
	}
	if got := nextAction(); got != "disliked" {
		t.Fatalf("after the repeat the next pick is %q", got)
	}
}
