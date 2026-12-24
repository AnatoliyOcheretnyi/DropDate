package episodes

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// The answer released clients get, in full. The literal below was also produced
// by the backend of commit 130bebc from the same rows.
func TestDefaultContinueAnswerIsUnchanged(t *testing.T) {
	db := testDatabase(t)
	u := newUser(t, db, "default@example.test")
	running := *withNext(show("Returning Series", 1), 1, 2, 3650)
	running.Next.AirDate = "2099-01-01"
	meta := map[int]release.SeriesSummary{1: *show("Ended", 2), 2: *show("Ended", 2), 3: running, 4: *show("Ended", 2)}
	for id, m := range meta {
		m.Title = "Series"
		meta[id] = m
	}
	// 1 is in progress, 2 finished long after the release, 3 waits, 4 finished before.
	exec(t, db, `insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,watched_at)
select $1,x.id,1,x.ep,true,x.at::timestamptz from (values (1,1,'2026-03-01 10:00Z'),(2,1,'2026-03-02 10:00Z'),(2,2,'2026-03-03 10:00Z'),(3,1,'2026-03-04 10:00Z'),(4,1,'2025-01-01 10:00Z'),(4,2,'2025-01-02 10:00Z')) x(id,ep,at)`, u)
	s := NewService(db, &stubProvider{meta: meta})
	s.cutoff = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	items, err := s.Continue(t.Context(), u, false)
	must(t, err)
	for i := range items {
		items[i].UpdatedAt = items[i].UpdatedAt.UTC()
	}
	got, err := json.Marshal(map[string]any{"items": items})
	must(t, err)
	want := `{"items":[` +
		`{"tmdbId":1,"title":"Series","posterUrl":"","seasonNumber":1,"episodeNumber":2,"updatedAt":"2026-03-01T10:00:00Z","watchedCount":1,"episodeCount":2,"availability":"aired"},` +
		`{"tmdbId":3,"title":"Series","posterUrl":"","seasonNumber":1,"episodeNumber":2,"updatedAt":"2026-03-04T10:00:00Z","watchedCount":1,"episodeCount":2,"availability":"upcoming","airDate":"2099-01-01"}]}`
	if string(got) != want {
		t.Fatalf("answer = %s", got)
	}
}
