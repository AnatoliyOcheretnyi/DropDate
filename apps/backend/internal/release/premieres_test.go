package release

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/tmdb"
)

const testMonday = "2027-03-01"

func day(value string) time.Time {
	parsed, err := time.Parse(time.DateOnly, value)
	if err != nil {
		panic(err)
	}
	return parsed
}

// premiereFake stands in for TMDB. Its lists hold titles of the test week only.
type premiereFake struct {
	mu sync.Mutex

	localFilms, worldFilms, newSeries, airing []DiscoverItem

	ukDates  map[int]string
	seasons  map[int][]Season
	broken   map[int]int // how many more checks of the title fail
	unknown  map[int]bool
	listDown map[string]bool // by media type
	// block, when set, holds lists back until it is closed or ctx ends.
	block chan struct{}
	// blockWeek limits block to one week.
	blockWeek string

	pending  []int
	localize func(call int, items []Suggestion) []Suggestion

	lists, checks, localizations int
	localizedAt                  []time.Time
}

func (f *premiereFake) Name() string { return "fake" }
func (f *premiereFake) Suggestions(context.Context, string, int) ([]Suggestion, error) {
	return nil, nil
}

func (f *premiereFake) Discover(ctx context.Context, p DiscoverParams) ([]DiscoverItem, error) {
	week := p.ReleaseDateGTE + p.AirDateGTE
	f.mu.Lock()
	f.lists++
	block, blockWeek := f.block, f.blockWeek
	f.mu.Unlock()
	if block != nil && (blockWeek == "" || blockWeek == week) {
		select {
		case <-block:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.listDown[p.MediaType] {
		return nil, errors.New("upstream is down")
	}
	if week != testMonday || p.Page != 1 {
		return nil, nil
	}
	switch {
	case p.MediaType == "movie" && p.Region == "UA":
		return slices.Clone(f.localFilms), nil
	case p.MediaType == "movie":
		return slices.Clone(f.worldFilms), nil
	case p.AirDateGTE != "":
		return slices.Clone(f.airing), nil
	default:
		return slices.Clone(f.newSeries), nil
	}
}

func (f *premiereFake) check(id int) error {
	f.checks++
	if f.unknown[id] {
		return ErrNotFound
	}
	if f.broken[id] > 0 {
		f.broken[id]--
		return errors.New("upstream is down")
	}
	return nil
}

func (f *premiereFake) UkrainianReleaseDate(_ context.Context, id int) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.ukDates[id], f.check(id)
}

func (f *premiereFake) Details(_ context.Context, id int, _ string) (Details, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return Details{ID: id, Seasons: f.seasons[id]}, f.check(id)
}

func (f *premiereFake) Recommendations(context.Context, int, string, int) ([]Suggestion, error) {
	return nil, nil
}

func (f *premiereFake) PendingMachineTitles(items []Suggestion) []Suggestion {
	return slices.DeleteFunc(slices.Clone(items), func(item Suggestion) bool { return !slices.Contains(f.pending, item.ID) })
}

func (f *premiereFake) LocalizeTitles(_ context.Context, items []Suggestion) []Suggestion {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.localizations++
	f.localizedAt = append(f.localizedAt, time.Now())
	if f.localize == nil {
		return items
	}
	return f.localize(f.localizations, slices.Clone(items))
}

func (f *premiereFake) count(value *int) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return *value
}

func film(id int, popularity float64, date string) DiscoverItem {
	return DiscoverItem{TMDBID: id, MediaType: "movie", Title: "Т" + strconv.Itoa(id), PosterURL: "p", Popularity: popularity, ReleaseDate: date}
}

func newPremiereService(t *testing.T, suggester SuggestionProvider) *Service {
	t.Helper()
	s := NewService(nil, suggester, log.New(io.Discard, "", 0))
	t.Cleanup(func() {
		s.stopPremieres()
		s.premieres.wg.Wait()
	})
	return s
}

func weekOf(s *Service, mediaType string) ([]Premiere, bool, error) {
	return s.Premieres(context.Background(), day(testMonday), day("2027-03-07"), mediaType)
}

func describe(items []Premiere) string {
	var out []string
	for _, item := range items {
		entry := fmt.Sprintf("%d@%s", item.ID, item.ReleaseDate[5:])
		if item.Season > 0 {
			entry += "s" + strconv.Itoa(item.Season)
		}
		out = append(out, entry)
	}
	return strings.Join(out, " ")
}

// expirePremieres makes every cached week due for a refresh.
func expirePremieres(s *Service) {
	s.premieres.mu.Lock()
	defer s.premieres.mu.Unlock()
	for _, entry := range s.premieres.entries {
		entry.refreshAt = time.Time{}
	}
}

func eventually(t *testing.T, what string, ready func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !ready() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(2 * time.Millisecond)
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// The Ukrainian list answers with the world date, so only release_dates dates it.
func TestPremieresDateAFilmByItsUkrainianRelease(t *testing.T) {
	transport := roundTrip(func(r *http.Request) (*http.Response, error) {
		q := r.URL.Query()
		holds := func(date string) bool {
			return date >= q.Get("release_date.gte")+q.Get("primary_release_date.gte") &&
				date <= q.Get("release_date.lte")+q.Get("primary_release_date.lte")
		}
		list := `{"results":[]}`
		found := `{"results":[{"id":5,"title":"Фільм","release_date":"2026-10-01","poster_path":"/p.jpg","popularity":3}]}`
		body := list
		switch {
		case r.URL.Path == "/3/movie/5/release_dates":
			body = `{"results":[{"iso_3166_1":"UA","release_dates":[{"type":3,"release_date":"2026-11-05T00:00:00.000Z"}]}]}`
		case r.URL.Path == "/3/discover/movie" && q.Get("page") == "1":
			if q.Get("region") == "UA" && holds("2026-11-05") || q.Get("region") == "" && holds("2026-10-01") {
				body = found
			}
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	client, err := tmdb.NewClient(&http.Client{Transport: transport}, "test")
	if err != nil {
		t.Fatal(err)
	}
	s := newPremiereService(t, NewTMDBSuggestionProvider(client).(SuggestionProvider))
	november, partial, err := s.Premieres(context.Background(), day("2026-11-01"), day("2026-11-30"), "movie")
	if err != nil || partial || describe(november) != "5@11-05" {
		t.Fatalf("november: %s %v %v", describe(november), partial, err)
	}
	october, partial, err := s.Premieres(context.Background(), day("2026-09-28"), day("2026-10-11"), "movie")
	if err != nil || partial || len(october) != 0 || october == nil {
		t.Fatalf("october: %#v %v %v", october, partial, err)
	}
}

func TestPremieresChooseFilmDatesAndSeasons(t *testing.T) {
	fake := &premiereFake{
		// 1: Ukrainian date in the week. 2: outside it. 3: none, known to the
		// world list. 4: none, only in the Ukrainian list. 5: world list only.
		localFilms: []DiscoverItem{film(1, 5, "2027-01-01"), film(2, 4, "2027-03-02"), film(3, 3, "2027-01-01"), film(4, 2, "2027-03-02")},
		worldFilms: []DiscoverItem{film(3, 3, "2027-03-03"), film(5, 1, "2027-03-04")},
		newSeries:  []DiscoverItem{film(10, 9, "2027-03-05")},
		airing:     []DiscoverItem{film(10, 9, "2020-01-01"), film(11, 8, "2020-01-01")},
		ukDates:    map[int]string{1: "2027-03-02", 2: "2027-04-01"},
		seasons: map[int][]Season{
			10: {{SeasonNumber: 2, AirDate: "2027-03-06"}},
			11: {{SeasonNumber: 1, AirDate: "2027-03-06"}, {SeasonNumber: 3, AirDate: "2027-03-06"}, {SeasonNumber: 4, AirDate: "2027-03-20"}},
		},
	}
	items, partial, err := weekOf(newPremiereService(t, fake), "all")
	if got, want := describe(items), "1@03-02 3@03-03 5@03-04 10@03-05 11@03-06s3"; err != nil || partial || got != want {
		t.Fatalf("got %q partial=%v err=%v, want %q", got, partial, err, want)
	}
	for _, item := range items {
		if item.Season > 0 {
			item.Season = 0
		}
	}
	encoded, _ := json.Marshal(items[0])
	if want := `{"id":1,"mediaType":"movie","title":"Т1","releaseDate":"2027-03-02","posterUrl":"p","backdropUrl":"","popularity":5}`; string(encoded) != want {
		t.Fatalf("json=%s", encoded)
	}
}

func TestPremieresCacheEmptyDayAfterSelection(t *testing.T) {
	adult := film(1, 100, testMonday)
	adult.Adult = true
	original := film(2, 6, testMonday)
	original.ForeignOriginal = true
	fake := &premiereFake{worldFilms: []DiscoverItem{adult, original}}
	s := newPremiereService(t, fake)
	for range 2 {
		items, partial, err := weekOf(s, "movie")
		if err != nil || partial || len(items) != 0 {
			t.Fatalf("items=%v partial=%v err=%v", items, partial, err)
		}
	}
	s.premieres.mu.Lock()
	defer s.premieres.mu.Unlock()
	entry := s.premieres.entries[premiereKey{"movie", testMonday}]
	if entry == nil || len(entry.items) != 0 || fake.count(&fake.lists) != 2*premiereListPages {
		t.Fatal("expected a cached empty week")
	}
}

func TestPremiereSelection(t *testing.T) {
	for _, genre := range []int{10763, 10764, 10766, 10767} {
		item := film(1, 100, testMonday)
		item.GenreIDs = []int{18, genre}
		if len(premiereCandidates([]DiscoverItem{item}, map[int]bool{}, 1)) != 0 {
			t.Errorf("accepted genre %d", genre)
		}
	}
	for _, tc := range []struct {
		title string
		score float64
		want  bool
	}{
		{"Unknown", 6, false}, {"Unknown", 9.99, false}, {"Unknown", 10, true},
		{"Новобранець", 1, true}, {"Новобранець", 0.99, false},
	} {
		item := film(1, tc.score, testMonday)
		item.Title = tc.title
		if got := len(premiereCandidates([]DiscoverItem{item}, map[int]bool{}, 1)) == 1; got != tc.want {
			t.Errorf("%s at %v accepted=%v", tc.title, tc.score, got)
		}
	}
}

func TestPremieresKeepTheMostPopularSixOfADay(t *testing.T) {
	fake := &premiereFake{}
	noPoster, noTitle := film(100, 99, testMonday), film(101, 98, testMonday)
	noPoster.PosterURL, noTitle.Title = "", ""
	fake.newSeries = []DiscoverItem{noPoster, noTitle, film(50, 5.5, testMonday), film(60, 50, "2027-03-03")}
	for id := 1; id <= 10; id++ {
		fake.worldFilms = append(fake.worldFilms, film(id, float64(id), testMonday))
	}
	items, _, err := weekOf(newPremiereService(t, fake), "all")
	want := "10@03-01 9@03-01 8@03-01 7@03-01 6@03-01 50@03-01 60@03-03"
	if got := describe(items); err != nil || got != want {
		t.Fatalf("got %q err=%v, want %q", got, err, want)
	}
}

func TestPremieresTolerateAndReportFailedChecks(t *testing.T) {
	many := &premiereFake{broken: map[int]int{}, seasons: map[int][]Season{1: {{SeasonNumber: 2, AirDate: testMonday}}}}
	for id := 100; id < 160; id++ {
		many.newSeries = append(many.newSeries, film(id, 1, testMonday))
	}
	for id := 1; id <= 24; id++ {
		many.airing = append(many.airing, film(id, 100, "2020-01-01"))
	}
	for id := 2; id <= 7; id++ {
		many.broken[id] = 100
	}
	s := newPremiereService(t, many)
	items, partial, err := weekOf(s, "tv")
	if err != nil || !partial || len(items) != 6 {
		t.Fatalf("items=%d partial=%v err=%v", len(items), partial, err)
	}
	s.premieres.mu.Lock()
	entry := s.premieres.entries[premiereKey{"tv", testMonday}]
	good := entry.good
	s.premieres.mu.Unlock()
	if good {
		t.Fatal("new series must not dilute the failures of the season search")
	}

	films := []DiscoverItem{film(1, 9, testMonday), film(2, 8, testMonday), film(3, 7, testMonday), film(4, 6, testMonday), film(5, 5, testMonday), film(6, 4, testMonday)}
	for _, tc := range []struct {
		name    string
		broken  map[int]int
		unknown map[int]bool
		partial bool
		items   int
	}{
		{"persistent", map[int]int{1: 100}, nil, true, 5},
		{"once", map[int]int{1: 1}, nil, false, 6},
		{"unknown to TMDB", nil, map[int]bool{1: true}, false, 5},
	} {
		s := newPremiereService(t, &premiereFake{worldFilms: films, broken: tc.broken, unknown: tc.unknown})
		items, partial, err := weekOf(s, "movie")
		if err != nil || partial != tc.partial || len(items) != tc.items {
			t.Fatalf("%s: items=%d partial=%v err=%v", tc.name, len(items), partial, err)
		}
		s.premieres.mu.Lock()
		entry := s.premieres.entries[premiereKey{"movie", testMonday}]
		ttl := time.Until(entry.refreshAt)
		good := entry.good
		s.premieres.mu.Unlock()
		if !good || tc.partial && ttl > premiereLossyTTL || !tc.partial && ttl < premiereTTL-time.Minute {
			t.Fatalf("%s: good=%v ttl=%v", tc.name, good, ttl)
		}
		// The cached answer stays marked.
		if _, partial, _ := weekOf(s, "movie"); partial != tc.partial {
			t.Fatalf("%s: cached partial=%v", tc.name, partial)
		}
	}
}

func TestPremieresKeepTheHealthyHalf(t *testing.T) {
	for down, want := range map[string]string{"movie": "2@03-01", "tv": "1@03-01"} {
		fake := &premiereFake{
			worldFilms: []DiscoverItem{film(1, 1, testMonday)},
			newSeries:  []DiscoverItem{film(2, 1, testMonday)},
			listDown:   map[string]bool{down: true},
		}
		items, partial, err := weekOf(newPremiereService(t, fake), "all")
		if err != nil || !partial || describe(items) != want {
			t.Fatalf("%s down: %q %v %v", down, describe(items), partial, err)
		}
	}
	down := &premiereFake{listDown: map[string]bool{"movie": true, "tv": true}}
	if _, _, err := weekOf(newPremiereService(t, down), "all"); !errors.Is(err, ErrPremieresUnavailable) {
		t.Fatalf("err=%v", err)
	}
	healthy := newPremiereService(t, &premiereFake{})
	if items, partial, err := weekOf(healthy, "all"); err != nil || partial || items == nil || len(items) != 0 {
		t.Fatalf("empty range: %#v %v %v", items, partial, err)
	}
}

func TestPremieresRefreshOnceAndKeepTheLastGoodWeek(t *testing.T) {
	fake := &premiereFake{worldFilms: []DiscoverItem{film(1, 1, testMonday)}}
	s := newPremiereService(t, fake)
	if _, _, err := weekOf(s, "movie"); err != nil {
		t.Fatal(err)
	}

	release := make(chan struct{})
	fake.mu.Lock()
	fake.listDown, fake.block, fake.lists = map[string]bool{"movie": true}, release, 0
	fake.mu.Unlock()
	expirePremieres(s)
	for range 5 {
		items, partial, err := weekOf(s, "movie")
		if err != nil || partial || describe(items) != "1@03-01" {
			t.Fatalf("while refreshing: %q %v %v", describe(items), partial, err)
		}
	}
	close(release)
	eventually(t, "the refresh to end", func() bool {
		s.premieres.mu.Lock()
		defer s.premieres.mu.Unlock()
		return len(s.premieres.flights) == 0
	})
	if lists := fake.count(&fake.lists); lists != 2*premiereListPages {
		t.Fatalf("one refresh reads %d lists, got %d", 2*premiereListPages, lists)
	}
	items, partial, err := weekOf(s, "movie")
	if err != nil || partial || describe(items) != "1@03-01" {
		t.Fatalf("after a failed refresh: %q %v %v", describe(items), partial, err)
	}
}

func TestPremieresReturnReadyWeeksWhenTimeRunsOut(t *testing.T) {
	release := make(chan struct{})
	fake := &premiereFake{worldFilms: []DiscoverItem{film(1, 1, testMonday)}, block: release, blockWeek: "2027-03-08"}
	s := newPremiereService(t, fake)
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	items, partial, err := s.Premieres(ctx, day(testMonday), day("2027-03-14"), "movie")
	if err != nil || !partial || describe(items) != "1@03-01" {
		t.Fatalf("%q %v %v", describe(items), partial, err)
	}
	// The build goes on and fills the cache.
	close(release)
	eventually(t, "the slow week", func() bool {
		s.premieres.mu.Lock()
		defer s.premieres.mu.Unlock()
		return s.premieres.entries[premiereKey{"movie", "2027-03-08"}] != nil
	})
}

func TestPremiereCacheIsBounded(t *testing.T) {
	s := newPremiereService(t, &premiereFake{})
	for i := range premiereCacheSize + 5 {
		monday := day(testMonday).AddDate(0, 0, 7*i)
		if _, _, err := s.Premieres(context.Background(), monday, monday, "movie"); err != nil {
			t.Fatal(err)
		}
	}
	s.premieres.mu.Lock()
	defer s.premieres.mu.Unlock()
	if len(s.premieres.entries) != premiereCacheSize || s.premieres.entries[premiereKey{"movie", testMonday}] != nil {
		t.Fatalf("entries=%d", len(s.premieres.entries))
	}
}

func TestPremiereTitlesAreTranslatedAfterTheBuild(t *testing.T) {
	fake := &premiereFake{
		worldFilms: []DiscoverItem{film(1, 10, testMonday), film(2, 1, testMonday)},
		pending:    []int{1},
		// The first attempt is refused, the next one succeeds.
		localize: func(call int, items []Suggestion) []Suggestion {
			if call > 1 {
				for i := range items {
					items[i].Title = "Назва"
				}
			}
			return items
		},
	}
	s := newPremiereService(t, fake)
	s.premieres.titleInterval, s.premieres.titleDelays = time.Millisecond, []time.Duration{time.Millisecond}

	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 20 {
				items, _, err := weekOf(s, "movie")
				if err != nil || len(items) != 2 || items[1].Title != "Т2" {
					t.Errorf("items=%+v err=%v", items, err)
					return
				}
			}
		}()
	}
	wg.Wait()
	eventually(t, "the translated title", func() bool {
		items, _, _ := weekOf(s, "movie")
		return items[0].Title == "Назва"
	})
	if calls, lists := fake.count(&fake.localizations), fake.count(&fake.lists); calls != 2 || lists != 2*premiereListPages {
		t.Fatalf("localizations=%d lists=%d", calls, lists)
	}
}

func TestPremiereTitleAttemptsAreLimitedAndSpaced(t *testing.T) {
	fake := &premiereFake{worldFilms: []DiscoverItem{film(1, 10, testMonday)}, pending: []int{1}}
	s := newPremiereService(t, fake)
	interval := 10 * time.Millisecond
	s.premieres.titleInterval, s.premieres.titleDelays = interval, []time.Duration{time.Millisecond}
	if _, _, err := weekOf(s, "movie"); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the job to be dropped", func() bool {
		s.premieres.mu.Lock()
		defer s.premieres.mu.Unlock()
		return len(s.premieres.jobs) == 0
	})
	fake.mu.Lock()
	defer fake.mu.Unlock()
	if fake.localizations != premiereTitleAttempts {
		t.Fatalf("attempts=%d", fake.localizations)
	}
	for i := 1; i < len(fake.localizedAt); i++ {
		if gap := fake.localizedAt[i].Sub(fake.localizedAt[i-1]); gap < interval-time.Millisecond {
			t.Fatalf("calls %v apart", gap)
		}
	}
}

func TestPremieresWarmTheCurrentWeekFirst(t *testing.T) {
	for now, want := range map[string]string{
		"2027-01-01T00:00:00Z":      "2026-12-28,2027-01-04,2027-01-11,2027-01-18,2027-01-25,2027-02-01,2027-02-08",
		"2027-01-28T18:28:45Z":      "2027-01-25,2027-02-01,2027-02-08,2026-12-28,2027-01-04,2027-01-11,2027-01-18",
		"2027-02-01T01:30:00+02:00": "2027-01-25,2027-02-01,2027-02-08,2026-12-28,2027-01-04,2027-01-11,2027-01-18",
	} {
		at, err := time.Parse(time.RFC3339, now)
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, monday := range premiereWarmOrder(at) {
			got = append(got, monday.Format(time.DateOnly))
		}
		if strings.Join(got, ",") != want {
			t.Errorf("warm order at %s = %v, want %s", now, got, want)
		}
	}
}

func TestRunStopsPremiereBuilds(t *testing.T) {
	fake := &premiereFake{block: make(chan struct{})}
	s := NewService(nil, fake, log.New(io.Discard, "", 0))
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() { defer close(stopped); s.Run(ctx) }()
	eventually(t, "the warm-up", func() bool { return fake.count(&fake.lists) > 0 })
	cancel()
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("Run did not stop")
	}
	// Nothing starts after that.
	lists := fake.count(&fake.lists)
	if _, _, err := weekOf(s, "movie"); !errors.Is(err, ErrPremieresUnavailable) || fake.count(&fake.lists) != lists {
		t.Fatalf("err=%v", err)
	}
}

func TestDiscoverItemsGainNoFields(t *testing.T) {
	encoded, err := json.Marshal(DiscoverItem{TMDBID: 1, ReleaseDate: testMonday, BackdropURL: "b", Adult: true, ForeignOriginal: true})
	if err != nil || string(encoded) != `{"tmdbId":1,"title":"","mediaType":""}` {
		t.Fatalf("%s %v", encoded, err)
	}
}

// A due week is answered from the cache and replaced by the next build.
func TestPremieresShowTheRefreshedWeek(t *testing.T) {
	fake := &premiereFake{worldFilms: []DiscoverItem{film(1, 1, testMonday)}}
	s := newPremiereService(t, fake)
	if _, _, err := weekOf(s, "movie"); err != nil {
		t.Fatal(err)
	}
	fake.mu.Lock()
	fake.worldFilms = []DiscoverItem{film(2, 1, testMonday)}
	fake.mu.Unlock()
	if items, _, _ := weekOf(s, "movie"); describe(items) != "1@03-01" {
		t.Fatalf("before the term: %q", describe(items))
	}
	expirePremieres(s)
	eventually(t, "the new week", func() bool {
		items, _, _ := weekOf(s, "movie")
		return describe(items) == "2@03-01"
	})
}

// Many first requests for a missing week share one build.
func TestPremieresBuildAMissingWeekOnce(t *testing.T) {
	release := make(chan struct{})
	fake := &premiereFake{worldFilms: []DiscoverItem{film(1, 1, testMonday)}, block: release}
	s := newPremiereService(t, fake)
	var wg sync.WaitGroup
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			items, partial, err := weekOf(s, "movie")
			if err != nil || partial || describe(items) != "1@03-01" {
				t.Errorf("%q %v %v", describe(items), partial, err)
			}
		}()
	}
	eventually(t, "the build", func() bool { return fake.count(&fake.lists) > 0 })
	time.Sleep(50 * time.Millisecond)
	close(release)
	wg.Wait()
	if lists := fake.count(&fake.lists); lists != 2*premiereListPages {
		t.Fatalf("lists=%d", lists)
	}
}

// A rebuild that lost a title to a failure does not replace the complete week,
// even though it found something.
func TestPremieresKeepTheCompleteWeekOverAnIncompleteOne(t *testing.T) {
	fake := &premiereFake{worldFilms: []DiscoverItem{film(1, 2, testMonday), film(2, 1, testMonday)}}
	s := newPremiereService(t, fake)
	if _, _, err := weekOf(s, "movie"); err != nil {
		t.Fatal(err)
	}
	fake.mu.Lock()
	fake.broken, fake.checks = map[int]int{1: 100}, 0
	fake.mu.Unlock()
	expirePremieres(s)
	weekOf(s, "movie")
	eventually(t, "the failed refresh", func() bool {
		s.premieres.mu.Lock()
		defer s.premieres.mu.Unlock()
		return fake.count(&fake.checks) > 0 && len(s.premieres.flights) == 0
	})
	items, partial, err := weekOf(s, "movie")
	if err != nil || partial || describe(items) != "1@03-01 2@03-01" {
		t.Fatalf("%q %v %v", describe(items), partial, err)
	}
}
