package release

import (
	"context"
	"errors"
	"io"
	"log"
	"slices"
	"testing"
	"time"
)

// cinemaFake is one film TMDB dates twice: in the world and in Ukraine.
type cinemaFake struct {
	*premiereFake
	world string
}

func (f *cinemaFake) Details(_ context.Context, id int, _ string) (Details, error) {
	return Details{ID: id, Title: "Бджоляр 2", MediaType: "movie", ReleaseDate: f.world}, nil
}

func (f *cinemaFake) Upcoming(_ context.Context, mediaType string, _ int) ([]Suggestion, error) {
	if mediaType != "movie" {
		return nil, nil
	}
	return []Suggestion{{ID: 1, Title: "Бджоляр 2", MediaType: "movie"}}, nil
}

// soon is a Thursday a few weeks ahead, so the tests do not age.
func soon() time.Time { return mondayOf(time.Now().UTC().Truncate(24*time.Hour)).AddDate(0, 0, 24) }

func newCinemaFake(world, local string) *cinemaFake {
	return &cinemaFake{premiereFake: &premiereFake{ukDates: map[int]string{1: local}}, world: world}
}

func newCinemaService(t *testing.T, f SuggestionProvider) *Service {
	t.Helper()
	s := newPremiereService(t, f)
	s.logger = log.New(io.Discard, "", 0)
	t.Cleanup(func() {
		s.home.mu.Lock()
		s.home.init()
		s.home.cancel()
		s.home.mu.Unlock()
		s.home.wg.Wait()
	})
	return s
}

func dates(items []Suggestion) []string {
	var out []string
	for _, item := range items {
		out = append(out, item.ReleaseDate)
	}
	return out
}

func TestUpcomingListsDateAFilmAsUkrainianCinemasDo(t *testing.T) {
	world, local := soon().Format(time.DateOnly), soon().AddDate(0, 0, 1).Format(time.DateOnly)
	yesterday := time.Now().AddDate(0, 0, -1).Format(time.DateOnly)
	for name, tc := range map[string]struct {
		local string
		down  int
		want  []string
	}{
		"two dates":                     {local: local, want: []string{local}},
		"no Ukrainian date":             {want: []string{world}},
		"lookup fails":                  {local: local, down: 100, want: []string{world}},
		"already in Ukrainian cinemas":  {local: yesterday},
		"Ukraine opens before the rest": {local: soon().AddDate(0, 0, -1).Format(time.DateOnly), want: []string{soon().AddDate(0, 0, -1).Format(time.DateOnly)}},
	} {
		t.Run(name, func(t *testing.T) {
			f := newCinemaFake(world, tc.local)
			f.broken = map[int]int{1: tc.down}
			s := newCinemaService(t, f)

			home, _, err := s.HomeUpcoming(context.Background(), 18)
			if err != nil || !slices.Equal(dates(home), tc.want) {
				t.Errorf("home: %v %v, want %v", dates(home), err, tc.want)
			}
			upcoming, err := s.Upcoming(context.Background(), "movie", 18)
			if err != nil || !slices.Equal(dates(upcoming), tc.want) {
				t.Errorf("upcoming: %v %v, want %v", dates(upcoming), err, tc.want)
			}
		})
	}
}

// A film that only discover offers gets its date after the list is built.
func TestHomeUpcomingRedatesDiscoveredFilms(t *testing.T) {
	world := soon().Format(time.DateOnly)
	yesterday := time.Now().AddDate(0, 0, -1).Format(time.DateOnly)
	local := soon().AddDate(0, 0, 1).Format(time.DateOnly)
	for name, tc := range map[string]struct {
		local string
		want  []string
	}{
		"two dates":                    {local, []string{local}},
		"already in Ukrainian cinemas": {yesterday, nil},
	} {
		t.Run(name, func(t *testing.T) {
			f := newCinemaFake(world, tc.local)
			s := newCinemaService(t, discoverOnly{f})
			s.upcoming = nil

			home, _, err := s.HomeUpcoming(context.Background(), 1)
			if !slices.Equal(dates(home), tc.want) {
				t.Fatalf("home: %v %v, want %v", dates(home), err, tc.want)
			}
		})
	}
}

// discoverOnly offers the film in every discover bucket.
type discoverOnly struct{ *cinemaFake }

func (d discoverOnly) Discover(_ context.Context, p DiscoverParams) ([]DiscoverItem, error) {
	if p.MediaType != "movie" {
		return nil, nil
	}
	return []DiscoverItem{{TMDBID: 1, MediaType: "movie", Title: "Бджоляр 2"}}, nil
}

func TestPremieresAndUpcomingAgreeAndAskOnce(t *testing.T) {
	world, local := soon(), soon().AddDate(0, 0, 1)
	f := newCinemaFake(world.Format(time.DateOnly), local.Format(time.DateOnly))
	monday := mondayOf(world)
	s := newCinemaService(t, weekOnly{f, monday.Format(time.DateOnly)})

	premieres, _, err := s.Premieres(context.Background(), monday, monday.AddDate(0, 0, 6), "movie")
	if err != nil {
		t.Fatal(err)
	}
	home, _, err := s.HomeUpcoming(context.Background(), 18)
	if err != nil || len(premieres) != 1 || len(home) != 1 {
		t.Fatalf("premieres %+v, home %+v, %v", premieres, home, err)
	}
	if premieres[0].ReleaseDate != home[0].ReleaseDate || home[0].ReleaseDate != local.Format(time.DateOnly) {
		t.Fatalf("premieres %s, home %s, want %s", premieres[0].ReleaseDate, home[0].ReleaseDate, local.Format(time.DateOnly))
	}
	if got := f.count(&f.checks); got != 1 {
		t.Fatalf("asked for the Ukrainian date %d times", got)
	}
}

// weekOnly lists the film in one week of the calendar.
type weekOnly struct {
	*cinemaFake
	monday string
}

func (w weekOnly) Discover(_ context.Context, p DiscoverParams) ([]DiscoverItem, error) {
	if p.MediaType != "movie" || p.ReleaseDateGTE != w.monday || p.Page != 1 {
		return nil, nil
	}
	return []DiscoverItem{film(1, 20, w.world)}, nil
}

func TestInCinemas(t *testing.T) {
	now := time.Now().UTC()
	at := func(years, days int) string { return now.AddDate(years, 0, days).Format(time.DateOnly) }
	for name, tc := range map[string]struct {
		media, world, local, want string
		failure                   error
		asked                     int
	}{
		"film":                   {media: "movie", world: at(0, 10), local: at(0, 11), want: at(0, 11), asked: 1},
		"out for a year":         {media: "movie", world: at(-1, 0), local: at(-1, 7), want: at(-1, 7), asked: 1},
		"opens here years later": {media: "movie", world: at(-3, 0), local: at(0, 10), want: at(0, 10), asked: 1},
		"no world date":          {media: "movie", local: at(0, 11), want: at(0, 11), asked: 1},
		"no Ukrainian date":      {media: "movie", world: at(0, 10), want: at(0, 10), asked: 1},
		"unknown to TMDB":        {media: "movie", world: at(0, 10), failure: ErrNotFound, want: at(0, 10), asked: 1},
		"lookup fails":           {media: "movie", world: at(0, 10), failure: errors.New("down"), want: at(0, 10), asked: 1},
		"series":                 {media: "tv", world: at(0, 10), local: at(0, 11), want: at(0, 10)},
	} {
		t.Run(name, func(t *testing.T) {
			f := &dateFake{date: tc.local, err: tc.failure}
			s := &Service{localDates: f}
			got := s.InCinemas(context.Background(), Details{ID: 1, MediaType: tc.media, ReleaseDate: tc.world})
			if got.ReleaseDate != tc.want || f.asked != tc.asked {
				t.Fatalf("date %q after %d lookups, want %q after %d", got.ReleaseDate, f.asked, tc.want, tc.asked)
			}
		})
	}
}

type dateFake struct {
	date  string
	err   error
	asked int
}

func (f *dateFake) UkrainianReleaseDate(context.Context, int) (string, error) {
	f.asked++
	return f.date, f.err
}

func TestUkrainianDateCache(t *testing.T) {
	f := &dateFake{err: errors.New("down")}
	s := &Service{localDates: f}
	ask := func() { _, _ = s.ukrainianDate(context.Background(), 1) }

	// A failure is not remembered, an answer is, also an empty one.
	ask()
	f.err = nil
	ask()
	ask()
	if f.asked != 2 {
		t.Fatalf("lookups = %d, want 2", f.asked)
	}
	// An old answer is asked for again.
	s.dates.entries[1] = localDate{expires: time.Now().Add(-time.Second)}
	ask()
	if f.asked != 3 {
		t.Fatalf("lookups = %d, want 3", f.asked)
	}
	for id := 2; id < localDateCacheSize+10; id++ {
		_, _ = s.ukrainianDate(context.Background(), id)
	}
	if len(s.dates.entries) > localDateCacheSize {
		t.Fatalf("cache holds %d", len(s.dates.entries))
	}
}

type movieInfo struct{ date time.Time }

func (movieInfo) Name() string { return "tmdb" }
func (p movieInfo) NextRelease(context.Context, string) (Info, error) {
	return Info{Type: "movie", NextRelease: p.date, Status: "released"}, nil
}
func (p movieInfo) LookupByID(ctx context.Context, _ int, _ string) (Info, error) {
	return p.NextRelease(ctx, "")
}

func TestNextReleaseDatesAFilmAsUkrainianCinemasDo(t *testing.T) {
	world, local := soon(), soon().AddDate(0, 0, 1)
	f := &dateFake{date: local.Format(time.DateOnly), err: errors.New("down")}
	s := NewService([]ReleaseProvider{movieInfo{world}}, nil, log.New(io.Discard, "", 0))
	s.localDates = f
	hint := &LookupHint{TMDBID: 1, MediaType: "movie", IDOnly: true}

	info, err := s.NextRelease(context.Background(), "Бджоляр 2", hint)
	if err != nil || !info.NextRelease.Equal(world) {
		t.Fatalf("with a failed lookup: %v %v", info.NextRelease, err)
	}
	// The general date of a failed lookup is not cached.
	f.err = nil
	info, err = s.NextRelease(context.Background(), "Бджоляр 2", hint)
	if err != nil || !info.NextRelease.Equal(local) || info.Status != "upcoming" {
		t.Fatalf("%v %s %v, want %v", info.NextRelease, info.Status, err, local)
	}
}

// hangingDates never answers about the films past answered.
type hangingDates struct {
	answered int
	date     string
}

func (h hangingDates) UkrainianReleaseDate(ctx context.Context, id int) (string, error) {
	if id <= h.answered {
		return h.date, nil
	}
	<-ctx.Done()
	return "", ctx.Err()
}

func TestInCinemasAllSharesOneTimeLimit(t *testing.T) {
	world, local := soon(), soon().AddDate(0, 0, 1)
	s := &Service{localDates: hangingDates{answered: 2, date: local.Format(time.DateOnly)}}
	// The first two dates are known before the others start to hang.
	for id := 1; id <= 2; id++ {
		if _, err := s.ukrainianDate(context.Background(), id); err != nil {
			t.Fatal(err)
		}
	}
	var ids []int
	var infos []*Info
	for id := 1; id <= 30; id++ {
		ids, infos = append(ids, id), append(infos, &Info{Type: "movie", NextRelease: world})
	}
	infos = append(infos, nil, &Info{Type: "tv", NextRelease: world})
	ids = append(ids, 0, 1)

	// Without a shared limit thirty hanging films would take far longer.
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	start := time.Now()
	s.InCinemasAll(ctx, ids, infos)
	if took := time.Since(start); took > time.Second {
		t.Fatalf("took %s", took)
	}
	for i, info := range infos {
		if info == nil {
			continue
		}
		want := world
		if i < 2 {
			want = local
		}
		if !info.NextRelease.Equal(want) {
			t.Errorf("film %d: %v, want %v", i+1, info.NextRelease, want)
		}
	}
}
