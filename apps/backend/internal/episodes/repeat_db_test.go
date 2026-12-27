package episodes

import (
	"database/sql"
	"reflect"
	"testing"
)

// repeatRows renders the series state without the timestamps a second run may
// move. status_at and position_at stay: a repeated tracking change is a no-op.
func repeatRows(t *testing.T, db *sql.DB) (out string) {
	t.Helper()
	if err := db.QueryRow(`select
		coalesce((select string_agg(j, E'\n' order by j) from (select (to_jsonb(p) - 'updated_at' - 'watched_at')::text j from episode_progress p) a), '') || E'\n--\n' ||
		coalesce((select string_agg(j, E'\n' order by j) from (select (to_jsonb(s) - 'updated_at')::text j from series_tracking s) b), '')`).Scan(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestRepeatEpisodeWrites(t *testing.T) {
	f := newFixture(t)
	ctx, s, db := t.Context(), f.s, f.db
	u := newUser(t, db, "a@example.test")

	twice := func(name string, write func() error) {
		t.Helper()
		must(t, write())
		// Continue caches a metadata snapshot, so it runs before the rows are read.
		cards := f.finished(u)
		once := repeatRows(t, db)
		if err := write(); err != nil {
			t.Fatalf("%s: second run: %v", name, err)
		}
		if got := repeatRows(t, db); got != once {
			t.Fatalf("%s: rows changed:\n%s\n---\n%s", name, once, got)
		}
		if got := f.finished(u); !reflect.DeepEqual(got, cards) {
			t.Fatalf("%s: finished cards %v, then %v", name, cards, got)
		}
	}
	track := func(name string, change func() (Tracking, error)) {
		t.Helper()
		var results []Tracking
		twice(name, func() error {
			r, err := change()
			results = append(results, r)
			return err
		})
		if !reflect.DeepEqual(results[0], results[1]) {
			t.Fatalf("%s: answers differ: %+v, %+v", name, results[0], results[1])
		}
	}
	eight := 8

	twice("mark an episode", func() error { return s.Set(ctx, u, 1, 1, 1, true) })
	twice("unmark it", func() error { return s.Set(ctx, u, 1, 1, 1, false) })
	twice("mark a season", func() error { return s.SetSeason(ctx, u, 2, 1, 2, true) })
	twice("unmark a season", func() error { return s.SetSeason(ctx, u, 2, 1, 2, false) })
	twice("rate", func() error { return s.Rate(ctx, u, 1, 1, 1, &eight) })

	// Marks made before the cutoff: the first write keeps their keys.
	f.watched(u, 3, longBefore, longBefore)
	twice("re-mark an old episode", func() error { return s.Set(ctx, u, 3, 1, 1, true) })
	f.watched(u, 4, longBefore, longBefore)
	twice("re-mark an old season", func() error { return s.SetSeason(ctx, u, 4, 1, 2, true) })
	f.watched(u, 5, longBefore, longBefore)
	twice("unmark an old episode", func() error { return s.Set(ctx, u, 5, 1, 2, false) })
	// Finished after the cutoff: the card stays once.
	f.watched(u, 6, longAfter)
	twice("finish a series", func() error { return s.Set(ctx, u, 6, 1, 2, true) })

	track("in progress, new series", func() (Tracking, error) { return s.SetInProgress(ctx, u, 10, true) })
	track("off", func() (Tracking, error) { return s.SetInProgress(ctx, u, 10, false) })
	track("off, never tracked", func() (Tracking, error) { return s.SetInProgress(ctx, u, 11, false) })
	track("restart a finished series", func() (Tracking, error) { return s.SetInProgress(ctx, u, 6, true) })
	track("off during a rewatch", func() (Tracking, error) { return s.SetInProgress(ctx, u, 6, false) })
	track("position forward", func() (Tracking, error) { return s.SetPosition(ctx, u, 12, 1, 2) })
	track("position back, a rewatch", func() (Tracking, error) { return s.SetPosition(ctx, u, 3, 1, 1) })
	track("position in specials", func() (Tracking, error) { return s.SetPosition(ctx, u, 13, 0, 1) })
	// Without metadata the decisions take other branches.
	track("in progress, unknown series", func() (Tracking, error) { return s.SetInProgress(ctx, u, 500, true) })
	track("position, unknown series", func() (Tracking, error) { return s.SetPosition(ctx, u, 501, 2, 3) })
}
