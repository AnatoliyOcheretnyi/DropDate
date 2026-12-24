package episodes

import (
	"database/sql"
	"encoding/json"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// Fixed moments around a cutoff in the past: the results do not depend on the
// day the test runs. Marks written by the service get now(), which is "after".
var (
	testCutoff = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	longBefore = testCutoff.AddDate(0, -1, 0)
	longAfter  = testCutoff.AddDate(0, 1, 0)
)

type fixture struct {
	t        *testing.T
	db       *sql.DB
	s        *Service
	provider *stubProvider
}

// newFixture offers ended series 1..99 with one season of two episodes.
func newFixture(t *testing.T) fixture {
	db := testDatabase(t)
	provider := &stubProvider{meta: map[int]release.SeriesSummary{}}
	for id := 1; id <= 99; id++ {
		provider.meta[id] = *show("Ended", 2)
	}
	s := NewService(db, provider)
	s.cutoff = testCutoff
	return fixture{t, db, s, provider}
}

// put stores a watched mark as it was made at that time; a zero time is undated.
func (f fixture) put(user string, id, season, episode int, when time.Time) {
	f.t.Helper()
	at := sql.NullTime{Time: when, Valid: !when.IsZero()}
	exec(f.t, f.db, `insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,watched_at) values($1,$2,$3,$4,true,$5)`, user, id, season, episode, at)
}

func (f fixture) watched(user string, id int, when ...time.Time) {
	f.t.Helper()
	for i, at := range when {
		f.put(user, id, 1, i+1, at)
	}
}

// finished returns the ids of the finished cards, in order.
func (f fixture) finished(user string) []int {
	f.t.Helper()
	items, err := f.s.Continue(f.t.Context(), user, true)
	must(f.t, err)
	ids := []int{}
	for _, item := range items {
		if item.Finished {
			ids = append(ids, item.TMDBID)
		}
	}
	return ids
}

func (f fixture) expect(user string, ids ...int) {
	f.t.Helper()
	if got := f.finished(user); !slices.Equal(got, ids) {
		f.t.Fatalf("finished = %v, want %v", got, ids)
	}
}

func TestFinishedSeries(t *testing.T) {
	f := newFixture(t)
	ctx := t.Context()
	s, db := f.s, f.db

	t.Run("each condition of the card", func(t *testing.T) {
		u := newUser(t, db, "cond@example.test")
		f.provider.meta[102] = *show("Returning Series", 2)
		f.watched(u, 1, longBefore, longAfter)    // card
		f.watched(u, 2, longBefore, longBefore)   // finished before
		f.watched(u, 3, time.Time{}, time.Time{}) // undated
		f.watched(u, 4, longAfter)                // an episode left
		f.watched(u, 102, longAfter, longAfter)   // still running
		f.watched(u, 5, longAfter, longAfter)     // stopped watching
		f.watched(u, 6, longAfter, longAfter)     // rewatching
		f.watched(u, 7, longBefore, testCutoff)   // exactly at the cutoff
		f.watched(u, 8, longBefore, testCutoff.Add(-time.Microsecond))
		_, err := s.SetInProgress(ctx, u, 5, false)
		must(t, err)
		_, err = s.SetInProgress(ctx, u, 6, true)
		must(t, err)
		f.expect(u, 1, 7)

		items, err := s.Continue(ctx, u, true)
		must(t, err)
		last := items[len(items)-1]
		if !last.Finished || last.SeasonNumber != 1 || last.EpisodeNumber != 2 || last.WatchedCount != 2 || last.EpisodeCount != 2 || last.Availability != "" || last.AirDate != "" || last.Rewatch {
			t.Fatalf("card: %+v", last)
		}
		plain, err := s.Continue(ctx, u, false)
		must(t, err)
		if len(plain) != len(items)-2 || slices.ContainsFunc(plain, func(i ContinueItem) bool { return i.Finished }) {
			t.Fatalf("default answer: %+v", plain)
		}
	})

	t.Run("a verdict hides the card and removing it brings it back", func(t *testing.T) {
		u := newUser(t, db, "verdict@example.test")
		f.watched(u, 1, longAfter, longAfter)
		save := func(media, list string) {
			exec(t, db, `insert into saved_titles(user_id,tmdb_id,media_type,title,poster_url,list_type) values($1,1,$2,'T','p',$3)`, u, media, list)
		}
		save("tv", "follow")
		save("tv", "watchlist")
		save("movie", "watched")
		f.expect(u, 1)
		for _, list := range []string{"watched", "liked", "favorite", "disliked"} {
			save("tv", list)
			f.expect(u)
			exec(t, db, `delete from saved_titles where user_id=$1 and list_type=$2 and media_type='tv'`, u, list)
			f.expect(u, 1)
		}
	})

	t.Run("a verdict leaves an unfinished series as it was", func(t *testing.T) {
		u := newUser(t, db, "unfinished@example.test")
		f.watched(u, 1, longAfter)
		exec(t, db, `insert into saved_titles(user_id,tmdb_id,media_type,title,poster_url,list_type) values($1,1,'tv','T','p','watched')`, u)
		for _, includeFinished := range []bool{false, true} {
			items, err := s.Continue(ctx, u, includeFinished)
			must(t, err)
			if len(items) != 1 || items[0].Finished || items[0].EpisodeNumber != 2 {
				t.Fatalf("includeFinished=%v: %+v", includeFinished, items)
			}
		}
	})

	t.Run("finishing after the cutoff, singly or by season", func(t *testing.T) {
		u := newUser(t, db, "new@example.test")
		must(t, s.Set(ctx, u, 1, 1, 1, true))
		must(t, s.Set(ctx, u, 1, 1, 2, true))
		must(t, s.SetSeason(ctx, u, 2, 1, 2, true))
		f.watched(u, 3, longBefore)
		must(t, s.Set(ctx, u, 3, 1, 2, true))
		// Re-marking the old episode changes nothing about the new one.
		must(t, s.Set(ctx, u, 3, 1, 1, true))
		f.expect(u, 3, 2, 1)
	})

	t.Run("caught up first, ended later", func(t *testing.T) {
		u := newUser(t, db, "later@example.test")
		f.provider.meta[103] = *show("Returning Series", 2)
		f.provider.meta[104] = *show("Returning Series", 2)
		f.watched(u, 103, longBefore, longBefore)
		f.watched(u, 104, longAfter, longAfter)
		f.expect(u)
		later := NewService(db, &stubProvider{meta: map[int]release.SeriesSummary{103: *show("Ended", 2), 104: *show("Ended", 2)}})
		later.cutoff = testCutoff
		exec(t, db, `update series_tracking set series_snapshot=null where user_id=$1`, u)
		fixture{t, db, later, nil}.expect(u, 104)
	})

	for name, action := range map[string]func(u string){
		"mark one again":    func(u string) { must(t, s.Set(ctx, u, 1, 1, 2, true)) },
		"mark season again": func(u string) { must(t, s.SetSeason(ctx, u, 1, 1, 2, true)) },
		"unmark and mark": func(u string) {
			must(t, s.Set(ctx, u, 1, 1, 2, false))
			must(t, s.Set(ctx, u, 1, 1, 2, true))
		},
		"unmark season and mark": func(u string) {
			must(t, s.SetSeason(ctx, u, 1, 1, 2, false))
			must(t, s.SetSeason(ctx, u, 1, 1, 2, true))
		},
		"rate": func(u string) {
			rating := 9
			must(t, s.Rate(ctx, u, 1, 1, 2, &rating))
		},
		"completed rewatch": func(u string) {
			state, err := s.SetInProgress(ctx, u, 1, true)
			must(t, err)
			if !state.Rewatch {
				t.Fatalf("not a rewatch: %+v", state)
			}
			must(t, s.Set(ctx, u, 1, 1, 1, true))
			must(t, s.Set(ctx, u, 1, 1, 2, true))
		},
		"watched status removed": func(u string) {
			exec(t, db, `insert into saved_titles(user_id,tmdb_id,media_type,title,poster_url,list_type) values($1,1,'tv','T','p','watched')`, u)
			exec(t, db, `delete from saved_titles where user_id=$1`, u)
		},
		"metadata refreshed": func(u string) {
			must(t, s.saveSnapshots(ctx, u, map[int]*release.SeriesSummary{1: show("Ended", 2)}))
		},
	} {
		for kind, old := range map[string]time.Time{"dated": longBefore, "undated": {}} {
			t.Run("old stays old: "+name+", "+kind, func(t *testing.T) {
				u := newUser(t, db, name+kind+"@example.test")
				f := fixture{t, db, s, f.provider}
				f.watched(u, 1, old, old)
				f.expect(u)
				action(u)
				f.expect(u)
				must(t, s.SetSeason(ctx, u, 1, 1, 2, true))
				must(t, s.saveSnapshots(ctx, u, map[int]*release.SeriesSummary{1: show("Ended", 2)}))
				f.expect(u)
			})
		}
	}

	t.Run("keys without metadata, and a wiped document", func(t *testing.T) {
		u := newUser(t, db, "keys@example.test")
		f.watched(u, 1, longBefore, longBefore)
		must(t, s.SetSeason(ctx, u, 1, 1, 2, true))
		var doc string
		must(t, db.QueryRow(`select series_snapshot::text from series_tracking where user_id=$1`, u).Scan(&doc))
		if doc != `{"watchedBeforeRelease": {"1:1": true, "1:2": true}}` {
			t.Fatalf("document = %s", doc)
		}
		stored, err := loadSeries(ctx, db, u, 1)
		must(t, err)
		if stored[1].snapshot != nil || len(stored[1].keptOld) != 2 {
			t.Fatalf("loaded: %+v", stored[1])
		}
		f.expect(u)
		// What a rollback does: the old backend replaces the document. The dates
		// are lost, so the series counts as new until the cutoff is moved.
		exec(t, db, `update series_tracking set series_snapshot='{}' where user_id=$1`, u)
		f.expect(u, 1)
		moved := NewService(db, f.provider)
		moved.cutoff = time.Now().Add(time.Hour)
		fixture{t, db, moved, nil}.expect(u)
	})

	t.Run("nothing is written before the cutoff", func(t *testing.T) {
		u := newUser(t, db, "before@example.test")
		early := NewService(db, f.provider)
		early.cutoff = time.Now().Add(time.Hour)
		f.watched(u, 1, longBefore, longBefore)
		must(t, early.Set(ctx, u, 1, 1, 1, true))
		must(t, early.SetSeason(ctx, u, 1, 1, 2, true))
		var rows int
		must(t, db.QueryRow(`select count(*) from series_tracking where user_id=$1`, u).Scan(&rows))
		if rows != 0 {
			t.Fatalf("rows = %d", rows)
		}
	})

	t.Run("concurrent writes keep both keys", func(t *testing.T) {
		for _, id := range []int{10, 11, 12, 13, 14, 15, 16, 17} {
			u := newUser(t, db, string(rune('a'+id))+"@race.test")
			f.watched(u, id, longBefore, longBefore)
			var wg sync.WaitGroup
			for episode := 1; episode <= 2; episode++ {
				wg.Add(1)
				go func() {
					defer wg.Done()
					if err := s.Set(ctx, u, id, 1, episode, true); err != nil {
						t.Error(err)
					}
				}()
			}
			wg.Wait()
			f.expect(u)
		}
	})

	t.Run("a failed mark keeps nothing", func(t *testing.T) {
		u := newUser(t, db, "fail@example.test")
		f.watched(u, 1, longBefore, longBefore)
		exec(t, db, `create function test_fail() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$`)
		exec(t, db, `create trigger test_fail before update on episode_progress for each row execute function test_fail()`)
		defer exec(t, db, `drop function test_fail() cascade`)
		before := dump(t, db, "episode_progress") + dump(t, db, "series_tracking")
		if s.Set(ctx, u, 1, 1, 1, true) == nil || s.SetSeason(ctx, u, 1, 1, 2, true) == nil {
			t.Fatal("expected the writes to fail")
		}
		if dump(t, db, "episode_progress")+dump(t, db, "series_tracking") != before {
			t.Fatal("a failed write changed data")
		}
	})

	t.Run("users are separate and reading changes nothing", func(t *testing.T) {
		a, b := newUser(t, db, "ua@example.test"), newUser(t, db, "ub@example.test")
		f.watched(a, 1, longAfter, longAfter)
		f.watched(b, 1, longBefore, longBefore)
		must(t, s.Set(ctx, b, 1, 1, 1, true))
		exec(t, db, `insert into saved_titles(user_id,tmdb_id,media_type,title,poster_url,list_type) values($1,1,'tv','T','p','watched')`, b)
		f.expect(a, 1)
		f.expect(b)
		data := func() string {
			return dump(t, db, "episode_progress") + dump(t, db, "saved_titles") + dump(t, db, `(select user_id,tmdb_id,status,status_at,position_season,position_episode,position_at,rewatch,series_snapshot->'watchedBeforeRelease' from series_tracking)`)
		}
		before := data()
		first, err := s.Continue(ctx, a, true)
		must(t, err)
		// Another process refreshes the metadata between two reads.
		must(t, s.saveSnapshots(ctx, a, map[int]*release.SeriesSummary{1: show("Ended", 2)}))
		restarted := NewService(db, &stubProvider{meta: f.provider.meta})
		restarted.cutoff = testCutoff
		second, err := restarted.Continue(ctx, a, true)
		must(t, err)
		x, _ := json.Marshal(first)
		y, _ := json.Marshal(second)
		if len(first) != 1 || string(x) != string(y) {
			t.Fatalf("reads differ: %s / %s", x, y)
		}
		if data() != before {
			t.Fatal("reading changed data")
		}
	})
}
