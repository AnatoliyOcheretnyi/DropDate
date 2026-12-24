package episodes

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

// testDatabase creates a throwaway database with all migrations. It reads only
// its own variable and refuses anything but a local dropdate_test server.
func testDatabase(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("DROPDATE_TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("DROPDATE_TEST_DATABASE_DSN is not set")
	}
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid test DSN")
	}
	local := strings.HasPrefix(cfg.Host, "/") || cfg.Host == "localhost" || cfg.Host == "127.0.0.1" || cfg.Host == "::1"
	if !local || !strings.HasPrefix(cfg.Database, "dropdate_test") {
		t.Fatal("the test database must be local and named dropdate_test*")
	}
	admin := stdlib.OpenDB(*cfg)
	name := fmt.Sprintf("dropdate_test_episodes_%d", time.Now().UnixNano())
	if _, err := admin.Exec("create database " + name); err != nil {
		t.Fatal(err)
	}
	target := cfg.Copy()
	target.Database = name
	db := stdlib.OpenDB(*target)
	t.Cleanup(func() {
		db.Close()
		if _, err := admin.Exec("drop database " + name + " with (force)"); err != nil {
			t.Error(err)
		}
		admin.Close()
	})
	files, err := filepath.Glob("../../migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatal("no migrations")
	}
	slices.Sort(files)
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		exec(t, db, string(raw))
	}
	return db
}

func exec(t *testing.T, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.ExecContext(context.Background(), query, args...); err != nil {
		t.Fatal(err)
	}
}

func newUser(t *testing.T, db *sql.DB, email string) (id string) {
	t.Helper()
	if err := db.QueryRow(`insert into users(email,password_hash) values($1,'x') returning id`, email).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

// dump renders a table's rows so that "nothing changed" can be asserted.
func dump(t *testing.T, db *sql.DB, table string) (out string) {
	t.Helper()
	if err := db.QueryRow(`select coalesce(string_agg(t::text, ',' order by t::text),'') from ` + table + ` t`).Scan(&out); err != nil {
		t.Fatal(err)
	}
	return out
}

func list(t *testing.T, s *Service, user string) map[int]ContinueItem {
	t.Helper()
	items, err := s.Continue(t.Context(), user, false)
	if err != nil {
		t.Fatal(err)
	}
	out := map[int]ContinueItem{}
	for _, item := range items {
		out[item.TMDBID] = item
	}
	if len(out) != len(items) {
		t.Fatal("duplicate series")
	}
	return out
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestStore(t *testing.T) {
	db := testDatabase(t)
	ctx := t.Context()
	provider := &stubProvider{meta: map[int]release.SeriesSummary{}}
	for id := 1; id <= 25; id++ {
		meta := show("Ended", 2, 2)
		meta.Title = fmt.Sprintf("TMDB %d", id)
		provider.meta[id] = *meta
	}
	s := NewService(db, provider)
	a, b := newUser(t, db, "a@example.test"), newUser(t, db, "b@example.test")

	// 25 watched series, one only rated (26) and one only saved (27).
	for id := 1; id <= 25; id++ {
		must(t, s.Set(ctx, a, id, 1, 1, true))
	}
	rating := 8
	must(t, s.Rate(ctx, a, 26, 1, 1, &rating))
	exec(t, db, `insert into saved_titles(user_id,tmdb_id,media_type,title,poster_url,list_type) values($1,1,'tv','Saved','p','follow'),($1,27,'tv','Only saved','p','follow')`, a)
	items, err := s.Continue(ctx, a, false)
	must(t, err)
	if len(items) != 25 || items[0].TMDBID != 25 {
		t.Fatalf("got %d items, first %d", len(items), items[0].TMDBID)
	}
	got := list(t, s, a)
	if got[1].Title != "Saved" || got[1].PosterURL != "p" || got[2].Title != "TMDB 2" || got[2].EpisodeNumber != 2 {
		t.Fatalf("items: %+v %+v", got[1], got[2])
	}
	// Snapshots keep titles through a restart during a TMDB outage.
	offline := NewService(db, &stubProvider{err: context.DeadlineExceeded})
	if again := list(t, offline, a); len(again) != 25 || again[2].Title != "TMDB 2" {
		t.Fatalf("offline: %d %+v", len(again), again[2])
	}

	t.Run("waiting series come after watchable ones", func(t *testing.T) {
		d := newUser(t, db, "d@example.test")
		provider := &stubProvider{meta: map[int]release.SeriesSummary{}}
		for id := 101; id <= 106; id++ {
			provider.meta[id] = *show("Returning Series", 2)
		}
		for _, id := range []int{105, 106} {
			provider.meta[id] = *withNext(show("Returning Series", 1), 1, 2, 3650)
		}
		// The waiting series have the newest activity.
		for id := 101; id <= 106; id++ {
			exec(t, db, `insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,watched_at) values($1,$2,1,1,true,now()+make_interval(secs=>$2::int-200))`, d, id)
		}
		items, err := NewService(db, provider).Continue(ctx, d, false)
		must(t, err)
		got := []int{}
		for _, item := range items {
			got = append(got, item.TMDBID)
		}
		if want := []int{104, 103, 102, 101, 106, 105}; !slices.Equal(got, want) {
			t.Fatalf("order = %v, want %v", got, want)
		}
	})

	t.Run("user B neither sees nor changes A", func(t *testing.T) {
		before := dump(t, db, "series_tracking")
		if len(list(t, s, b)) != 0 {
			t.Fatal("B sees A's series")
		}
		state, err := s.Tracking(ctx, b, 2)
		must(t, err)
		if state.InProgress || state.SeasonNumber != nil {
			t.Fatalf("B sees A's state: %+v", state)
		}
		_, err = s.SetInProgress(ctx, b, 2, false)
		must(t, err)
		_, err = s.SetPosition(ctx, b, 3, 2, 1)
		must(t, err)
		if len(list(t, s, a)) != 25 || list(t, s, a)[3].SeasonNumber != 1 {
			t.Fatal("B changed A's slider")
		}
		var owned int
		must(t, db.QueryRow(`select count(*) from series_tracking where user_id=$1`, a).Scan(&owned))
		if owned != 25 || !strings.Contains(before, a) {
			t.Fatalf("A rows = %d", owned)
		}
	})

	t.Run("clear survives rating and unmarking, a later mark restores", func(t *testing.T) {
		for range 2 {
			state, err := s.SetInProgress(ctx, a, 4, false)
			must(t, err)
			if state.InProgress {
				t.Fatal("not cleared")
			}
		}
		must(t, s.Rate(ctx, a, 4, 1, 1, &rating))
		must(t, s.Set(ctx, a, 4, 1, 1, false))
		if _, ok := list(t, s, a)[4]; ok {
			t.Fatal("cleared series returned")
		}
		must(t, s.Set(ctx, a, 4, 1, 2, true))
		if _, ok := list(t, s, a)[4]; !ok {
			t.Fatal("a new mark did not restore the series")
		}
	})

	t.Run("unmarking all removes only automatic series and deletes nothing", func(t *testing.T) {
		_, err := s.SetInProgress(ctx, a, 6, true)
		must(t, err)
		must(t, s.Set(ctx, a, 5, 1, 1, false))
		must(t, s.Set(ctx, a, 6, 1, 1, false))
		got := list(t, s, a)
		if _, ok := got[5]; ok {
			t.Fatal("automatic series stayed")
		}
		if got[6].EpisodeNumber != 1 {
			t.Fatal("manual series left")
		}
		progress, err := s.List(ctx, a, 5)
		must(t, err)
		if len(progress) != 1 {
			t.Fatalf("progress rows = %d", len(progress))
		}
	})

	t.Run("finish, restart, finish, restart", func(t *testing.T) {
		watchAll := func() {
			must(t, s.SetSeason(ctx, a, 7, 1, 2, true))
			must(t, s.SetSeason(ctx, a, 7, 2, 2, true))
		}
		_, err := s.SetInProgress(ctx, a, 7, true)
		must(t, err)
		for range 2 {
			watchAll()
			if _, ok := list(t, s, a)[7]; ok {
				t.Fatal("finished series stayed")
			}
			state, err := s.SetInProgress(ctx, a, 7, true)
			must(t, err)
			again, err := s.SetInProgress(ctx, a, 7, true)
			must(t, err)
			if !state.InProgress || !state.Rewatch || *again.SeasonNumber != 1 || *again.EpisodeNumber != 1 {
				t.Fatalf("restart: %+v %+v", state, again)
			}
			var end int
			must(t, db.QueryRow(`select rewatch_end_episode from series_tracking where user_id=$1 and tmdb_id=7`, a).Scan(&end))
			must(t, s.Set(ctx, a, 7, 1, 1, true))
			if item := list(t, s, a)[7]; item.EpisodeNumber != 2 || !item.Rewatch {
				t.Fatalf("rewatch: %+v", item)
			}
		}
	})

	t.Run("a failed write leaves nothing changed", func(t *testing.T) {
		exec(t, db, `create function test_fail() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$`)
		exec(t, db, `create trigger test_fail before insert or update on episode_progress for each row when (new.episode_number=2) execute function test_fail()`)
		exec(t, db, `create trigger test_fail before update of status on series_tracking for each row execute function test_fail()`)
		defer exec(t, db, `drop function test_fail() cascade`)
		progress := dump(t, db, "episode_progress")
		tracked := dump(t, db, `(select user_id,tmdb_id,status,status_at,position_season,position_episode,position_at,rewatch from series_tracking)`)
		slider := list(t, s, a)
		if s.SetSeason(ctx, a, 8, 2, 2, true) == nil {
			t.Fatal("expected the season write to fail")
		}
		if _, err := s.SetPosition(ctx, a, 8, 2, 2); err == nil {
			t.Fatal("expected the tracking write to fail")
		}
		if dump(t, db, "episode_progress") != progress || dump(t, db, `(select user_id,tmdb_id,status,status_at,position_season,position_episode,position_at,rewatch from series_tracking)`) != tracked {
			t.Fatal("a failed write changed data")
		}
		if list(t, s, a)[8] != slider[8] {
			t.Fatal("slider changed")
		}
	})

	t.Run("100 series with a hanging TMDB", func(t *testing.T) {
		c := newUser(t, db, "c@example.test")
		exec(t, db, `insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,watched_at) select $1,g,1,1,true,now() from generate_series(1,100) g`, c)
		hanging := &stubProvider{hang: true}
		started := time.Now()
		got := list(t, NewService(db, hanging), c)
		if len(got) != 100 || got[50].Title != placeholderTitle || got[50].Availability != availabilityUnknown {
			t.Fatalf("got %d, %+v", len(got), got[50])
		}
		if elapsed := time.Since(started); elapsed > 8*time.Second || hanging.max > maxTMDBCalls {
			t.Fatalf("elapsed %s, peak %d", elapsed, hanging.max)
		}
	})

	t.Run("queries of the previous backend still run", func(t *testing.T) {
		rows, err := db.Query(`with active as(select distinct on(tmdb_id)tmdb_id,season_number,updated_at from episode_progress where user_id=$1 and watched order by tmdb_id,updated_at desc),next_ep as(select a.*,coalesce((select min(gs) from generate_series(1,(select coalesce(max(episode_number),0)+1 from episode_progress p where p.user_id=$1 and p.tmdb_id=a.tmdb_id and p.season_number=a.season_number and p.watched))gs where not exists(select 1 from episode_progress p where p.user_id=$1 and p.tmdb_id=a.tmdb_id and p.season_number=a.season_number and p.episode_number=gs and p.watched)),1)episode_number from active a),titles as(select distinct on(tmdb_id)tmdb_id,title,coalesce(poster_url,'')poster_url from saved_titles where user_id=$1 and media_type='tv' order by tmdb_id,updated_at desc)select n.tmdb_id,t.title,t.poster_url,n.season_number,n.episode_number,n.updated_at,(select count(*) from episode_progress p where p.user_id=$1 and p.tmdb_id=n.tmdb_id and p.season_number=n.season_number and p.watched)watched_count from next_ep n join titles t using(tmdb_id)order by n.updated_at desc limit 20`, a)
		must(t, err)
		defer rows.Close()
		if !rows.Next() {
			t.Fatal("no rows")
		}
		// List, Rate, Set and SetSeason keep their SQL and ran above.
	})

	t.Run("deleting the user cascades", func(t *testing.T) {
		exec(t, db, `delete from users where id=$1`, a)
		var left int
		must(t, db.QueryRow(`select count(*) from series_tracking where user_id=$1`, a).Scan(&left))
		if left != 0 {
			t.Fatalf("rows left = %d", left)
		}
	})
}
