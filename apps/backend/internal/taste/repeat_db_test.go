package taste_test

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/saved"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/taste"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

// state renders everything onboarding writes, without the timestamps a second
// run may move.
func state(t *testing.T, db *sql.DB) (out string) {
	t.Helper()
	if err := db.QueryRow(`select
		coalesce((select string_agg((to_jsonb(u) - 'updated_at' - 'taste_onboarding_snoozed_until')::text, E'\n' order by u.id) from users u), '') ||
		coalesce((select string_agg(j, E'\n' order by j) from (select (to_jsonb(f) - 'updated_at')::text j from taste_onboarding_title_feedback f) a), '') ||
		coalesce((select string_agg(j, E'\n' order by j) from (select (to_jsonb(s) - 'updated_at')::text j from saved_titles s) b), '')`).Scan(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func user(t *testing.T, db *sql.DB) (id string) {
	t.Helper()
	if err := db.QueryRow(`insert into users(email,password_hash) values('a@example.test','x') returning id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestRepeatOnboarding(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := taste.NewService(db)
	library := saved.NewService(saved.NewStore(db))
	u := user(t, db)

	// Each write is followed by the status read the handler makes.
	twice := func(name string, write func() error) {
		t.Helper()
		run := func() string {
			t.Helper()
			if err := write(); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			if _, err := s.OnboardingStatus(ctx, u); err != nil {
				t.Fatalf("%s: status: %v", name, err)
			}
			return state(t, db)
		}
		if once, again := run(), run(); once != again {
			t.Fatalf("%s: rows changed:\n%s\n---\n%s", name, once, again)
		}
	}
	// feedback is the "feedback" action of POST /taste/onboarding (titles).
	feedback := func(id int, sentiment string) func() error {
		return func() error {
			if err := s.RecordTitleFeedback(ctx, u, taste.TitleFeedback{TMDBID: id, MediaType: "movie", Title: "Фільм", Sentiment: sentiment}); err != nil {
				return err
			}
			_, err := library.Upsert(ctx, saved.UpsertInput{UserID: u, TMDBID: id, MediaType: "movie", Title: "Фільм", Status: "released", ListType: sentiment})
			return err
		}
	}

	twice("snooze", func() error { return s.SnoozeOnboarding(ctx, u, time.Now().Add(24*time.Hour)) })
	twice("liked title", feedback(1, "liked"))
	twice("same title disliked", feedback(1, "disliked"))
	twice("watchlist title", feedback(2, "watchlist"))
	twice("complete", func() error { return s.CompleteOnboarding(ctx, u) })
}

// Why POST /taste is 'once': every run is another comparison.
func TestRepeatComparisonGrowsCounters(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := taste.NewService(db)
	u := user(t, db)
	for range 2 {
		if err := s.Compare(ctx, u, "genre", "action", "comedy", "left"); err != nil {
			t.Fatal(err)
		}
	}
	var comparisons, wins int
	if err := db.QueryRow(`select comparisons, wins from taste_rankings where user_id=$1 and item_id='action'`, u).Scan(&comparisons, &wins); err != nil {
		t.Fatal(err)
	}
	if comparisons != 2 || wins != 2 {
		t.Fatalf("comparisons %d, wins %d", comparisons, wins)
	}
}
