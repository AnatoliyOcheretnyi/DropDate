package saved_test

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/achievements"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/saved"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

// rows renders a table without the timestamps a second run may move.
func rows(t *testing.T, db *sql.DB, table string) (out string) {
	t.Helper()
	if err := db.QueryRow(`select coalesce(string_agg(j, E'\n' order by j), '') from (select (to_jsonb(x) - 'updated_at')::text j from ` + table + ` x) s`).Scan(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func user(t *testing.T, db *sql.DB, email string) (id string) {
	t.Helper()
	if err := db.QueryRow(`insert into users(email,password_hash) values($1,'x') returning id`, email).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestRepeatSavedWrites(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	service := saved.NewService(saved.NewStore(db))
	unlocks := achievements.NewService(achievements.NewStore(db), nil)
	future := time.Date(time.Now().Year()+1, 9, 30, 0, 0, 0, 0, time.UTC)
	watched := time.Date(2025, 3, 1, 12, 0, 0, 0, time.UTC)
	five, eight, two := 5, 8, 2

	// twice runs the write once, then again: the second run must leave the same rows.
	twice := func(t *testing.T, write func() error) {
		t.Helper()
		if err := write(); err != nil {
			t.Fatal(err)
		}
		once, onceUnlocks := rows(t, db, "saved_titles"), rows(t, db, "user_achievement_unlocks")
		if err := write(); err != nil {
			t.Fatalf("second run: %v", err)
		}
		if got := rows(t, db, "saved_titles"); got != once {
			t.Fatalf("saved_titles changed:\n%s\n---\n%s", once, got)
		}
		if got := rows(t, db, "user_achievement_unlocks"); got != onceUnlocks {
			t.Fatalf("unlocks changed:\n%s\n---\n%s", onceUnlocks, got)
		}
	}
	// post is POST /saved: the upsert and the achievements record the handler runs.
	post := func(in saved.UpsertInput) func() error {
		return func() error {
			item, err := service.Upsert(ctx, in)
			if err != nil {
				return err
			}
			_, err = unlocks.RecordProgress(ctx, in.UserID, item.ListTypes[0])
			return err
		}
	}

	a := user(t, db, "a@example.test")
	base := saved.UpsertInput{UserID: a, TMDBID: 1, MediaType: "movie", Title: "Фільм", Status: "released"}
	with := func(change func(*saved.UpsertInput)) saved.UpsertInput {
		in := base
		change(&in)
		return in
	}

	t.Run("new with date, rating and view", func(t *testing.T) {
		twice(t, post(with(func(in *saved.UpsertInput) {
			in.ListType, in.NextRelease, in.Status = "follow", &future, "upcoming"
		})))
		twice(t, post(with(func(in *saved.UpsertInput) {
			in.ListType, in.UserRating, in.LastWatched, in.WatchCount = "favorite", &five, &watched, &two
		})))
	})
	t.Run("move between status lists", func(t *testing.T) {
		twice(t, post(with(func(in *saved.UpsertInput) { in.ListType = "liked" })))
		twice(t, post(with(func(in *saved.UpsertInput) { in.ListType, in.UserRating = "watched", &eight })))
		twice(t, post(with(func(in *saved.UpsertInput) { in.ListType = "disliked" })))
	})
	t.Run("non-status list carrying another row's rating", func(t *testing.T) {
		twice(t, post(with(func(in *saved.UpsertInput) { in.ListType = "watchlist" })))
	})
	t.Run("update stats", func(t *testing.T) {
		twice(t, func() error { return service.UpdateStats(ctx, a, 1, "movie", "watchlist", &eight, &two, &watched) })
		twice(t, func() error { return service.UpdateStats(ctx, a, 1, "movie", "follow", &five, nil, nil) })
	})
	t.Run("delete one list, then all", func(t *testing.T) {
		twice(t, func() error { return service.Remove(ctx, a, 1, "movie", "watchlist") })
		twice(t, func() error { return service.Remove(ctx, a, 1, "movie", "") })
	})
}
