package release

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// slowSource is a TMDB stand-in with adjustable latency and failures. Its
// discover results are empty for country buckets, like a thin release window.
type slowSource struct {
	mu                          sync.Mutex
	discoverDelay, detailsDelay time.Duration
	broken, brokenTV            bool
	bucketItems                 bool
	noDetailsTV, noTopRated     bool
	noUpcoming                  bool
	tvCount, popularCount       int
	popularFrom, stuckID        int
	active, peak                atomic.Int32
	discoverCalls               atomic.Int32
}

func (p *slowSource) set(change func()) {
	p.mu.Lock()
	defer p.mu.Unlock()
	change()
}

func (p *slowSource) wait(ctx context.Context, delay *time.Duration, mediaType string) error {
	p.mu.Lock()
	d, broken := *delay, p.broken || (p.brokenTV && mediaType == "tv")
	p.mu.Unlock()
	active := p.active.Add(1)
	defer p.active.Add(-1)
	for peak := p.peak.Load(); active > peak && !p.peak.CompareAndSwap(peak, active); peak = p.peak.Load() {
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(d):
	}
	if broken {
		return errors.New("upstream is down")
	}
	return nil
}

func (p *slowSource) list(mediaType string, from, count int) []Suggestion {
	if mediaType == "tv" {
		from += 1000
		p.mu.Lock()
		if p.tvCount > 0 {
			count = p.tvCount
		}
		p.mu.Unlock()
	}
	out := make([]Suggestion, count)
	for i := range out {
		out[i] = Suggestion{ID: from + i, MediaType: mediaType, Title: fmt.Sprint(from + i)}
	}
	return out
}

func (p *slowSource) Discover(ctx context.Context, params DiscoverParams) ([]DiscoverItem, error) {
	p.discoverCalls.Add(1)
	if err := p.wait(ctx, &p.discoverDelay, params.MediaType); err != nil {
		return nil, err
	}
	p.mu.Lock()
	buckets := p.bucketItems
	p.mu.Unlock()
	if !buckets || params.VoteCountGTE == 0 || len(params.WithOriginCountry) != 0 {
		return nil, nil
	}
	var out []DiscoverItem
	for _, item := range p.list(params.MediaType, 500, 3) {
		out = append(out, DiscoverItem{TMDBID: item.ID, MediaType: item.MediaType, Title: item.Title})
	}
	return out, nil
}

// Upcoming answers with titles that are already out, Popular and TopRated hold
// the future ones, so the supplement has to check many candidates.
func (p *slowSource) Upcoming(ctx context.Context, mediaType string, limit int) ([]Suggestion, error) {
	if err := p.wait(ctx, &p.discoverDelay, mediaType); err != nil {
		return nil, err
	}
	p.mu.Lock()
	down := p.noUpcoming
	p.mu.Unlock()
	if down {
		return nil, errors.New("upcoming is down")
	}
	return p.list(mediaType, 1, 20), nil
}

func (p *slowSource) Popular(ctx context.Context, mediaType string, limit int) ([]Suggestion, error) {
	if err := p.wait(ctx, &p.discoverDelay, mediaType); err != nil {
		return nil, err
	}
	p.mu.Lock()
	from, count := max(p.popularFrom, 100), max(p.popularCount, 30)
	p.mu.Unlock()
	return p.list(mediaType, from, count), nil
}

func (p *slowSource) TopRated(ctx context.Context, mediaType string, limit int) ([]Suggestion, error) {
	p.mu.Lock()
	down := p.noTopRated
	p.mu.Unlock()
	if down {
		return nil, errors.New("top rated is down")
	}
	return p.Popular(ctx, mediaType, limit)
}

// Details dates a title by its id: below 100 it is already out, otherwise the
// higher the id the sooner it comes out.
func (p *slowSource) Details(ctx context.Context, id int, mediaType string) (Details, error) {
	if err := p.wait(ctx, &p.detailsDelay, mediaType); err != nil {
		return Details{}, err
	}
	p.mu.Lock()
	down, stuck := p.noDetailsTV && mediaType == "tv", p.stuckID != 0 && id%1000 == p.stuckID
	p.mu.Unlock()
	if down {
		return Details{}, errors.New("details are down")
	}
	if stuck {
		<-ctx.Done()
		return Details{}, ctx.Err()
	}
	date := time.Now().AddDate(0, 0, 2000-id).Format(time.DateOnly)
	if id%1000 < 100 {
		date = "2000-01-01"
	}
	return Details{ID: id, MediaType: mediaType, ReleaseDate: date, FirstAirDate: date}, nil
}

func (p *slowSource) Recommendations(context.Context, int, string, int) ([]Suggestion, error) {
	return nil, nil
}

func slowService(p *slowSource) *Service {
	return &Service{discover: p, upcoming: p, popular: p, topRated: p, details: p}
}

func homeWithin(s *Service, budget time.Duration) ([]Suggestion, []Suggestion, error) {
	ctx, cancel := context.WithTimeout(context.Background(), budget)
	defer cancel()
	return s.HomeUpcoming(ctx, 18)
}

func TestHomeUpcomingFillsWithinBudgetWhenDetailsAreSlow(t *testing.T) {
	p := &slowSource{detailsDelay: 50 * time.Millisecond}
	movies, series, err := homeWithin(slowService(p), 1200*time.Millisecond)
	if err != nil || len(movies) != 18 || len(series) != 8 {
		t.Fatalf("movies=%d series=%d err=%v", len(movies), len(series), err)
	}
	if peak := p.peak.Load(); peak > 8 {
		t.Fatalf("concurrent upstream requests = %d", peak)
	}
}

func TestHomeUpcomingKeepsBuildingWhenDiscoverIsSlow(t *testing.T) {
	p := &slowSource{discoverDelay: 150 * time.Millisecond}
	s := slowService(p)
	_, _, _ = homeWithin(s, 50*time.Millisecond) // the cold request gives up
	time.Sleep(1500 * time.Millisecond)
	movies, series, err := homeWithin(s, 50*time.Millisecond)
	if err != nil || len(movies) == 0 || len(series) == 0 {
		t.Fatalf("movies=%d series=%d err=%v", len(movies), len(series), err)
	}
}

func TestHomeUpcomingReturnsCollectedBucketsWhenDiscoverIsSlow(t *testing.T) {
	// 200 ms per call: the first wave of buckets fits the budget, the rest do not.
	p := &slowSource{discoverDelay: 200 * time.Millisecond, bucketItems: true}
	movies, series, _ := homeWithin(slowService(p), 320*time.Millisecond)
	if len(movies) == 0 || len(series) == 0 {
		t.Fatalf("movies=%d series=%d", len(movies), len(series))
	}
}

func TestHomeUpcomingAnswersAColdRequestWhenBucketsAreSlowAndEmpty(t *testing.T) {
	// 200 ms per call: the budget holds one wave of lists, not two in turn.
	p := &slowSource{discoverDelay: 200 * time.Millisecond}
	s := slowService(p)
	s.upcoming = futureList{p}
	movies, series, _ := homeWithin(s, 350*time.Millisecond)
	if len(movies) == 0 || len(series) == 0 {
		t.Fatalf("movies=%d series=%d", len(movies), len(series))
	}
	if peak := p.peak.Load(); peak > upstreamSlots {
		t.Fatalf("concurrent upstream requests = %d", peak)
	}
}

// fullBuckets fills the whole rail from the first bucket.
type fullBuckets struct{ *slowSource }

func (p fullBuckets) Discover(_ context.Context, params DiscoverParams) ([]DiscoverItem, error) {
	if len(params.WithOriginCountry) != 0 {
		return nil, nil
	}
	var out []DiscoverItem
	for _, item := range p.list(params.MediaType, 500, 18) {
		out = append(out, DiscoverItem{TMDBID: item.ID, MediaType: item.MediaType, Title: item.Title})
	}
	return out, nil
}

func TestHomeUpcomingIgnoresAnUnneededUpcomingFailure(t *testing.T) {
	p := &slowSource{noUpcoming: true}
	s := slowService(p)
	s.discover = fullBuckets{p}
	movies, series, err := homeWithin(s, time.Second)
	if err != nil || len(movies) != 18 || len(series) != 8 {
		t.Fatalf("movies=%d series=%d err=%v", len(movies), len(series), err)
	}
	s.home.mu.Lock()
	entry := s.home.entries[18]
	s.home.mu.Unlock()
	if !entry.movies.good || !entry.series.good {
		t.Fatal("a list that was not needed marked the result as incomplete")
	}
}

func TestHomeUpcomingServesLastGoodResultWhenSourceBreaks(t *testing.T) {
	p := &slowSource{}
	s := slowService(p)
	if movies, _, err := homeWithin(s, time.Second); err != nil || len(movies) == 0 {
		t.Fatalf("warm up: movies=%d err=%v", len(movies), err)
	}
	p.set(func() { p.broken = true })
	movies, series, err := homeWithin(s, time.Second)
	if err != nil || len(movies) != 18 || len(series) != 8 {
		t.Fatalf("movies=%d series=%d err=%v", len(movies), len(series), err)
	}
}

func TestUpcomingBoundsLimit(t *testing.T) {
	s := slowService(&slowSource{})
	// An unbounded limit used to panic in make().
	if _, err := s.Upcoming(context.Background(), "movie", 1<<62); err != nil {
		t.Fatal(err)
	}
}

// expire makes the cached entry stale and returns how to wait for its refresh.
func expire(s *Service) (wait func()) {
	s.home.mu.Lock()
	defer s.home.mu.Unlock()
	entry := s.home.entries[18]
	entry.refreshAt = time.Now().Add(-time.Second)
	s.home.entries[18] = entry
	return func() { s.home.wg.Wait() }
}

func TestHomeUpcomingKeepsLastGoodResultAfterFailedRefresh(t *testing.T) {
	p := &slowSource{}
	s := slowService(p)
	good, _, err := homeWithin(s, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	p.set(func() { p.broken = true })
	wait := expire(s)
	for range 2 { // stale while refreshing, then after the refresh has failed
		movies, series, err := homeWithin(s, time.Second)
		if err != nil || !slices.Equal(movies, good) || len(series) != 8 {
			t.Fatalf("movies=%d series=%d err=%v", len(movies), len(series), err)
		}
		wait()
	}
}

func TestHomeUpcomingRefreshesOnceInTheBackground(t *testing.T) {
	p := &slowSource{}
	s := slowService(p)
	if _, _, err := homeWithin(s, time.Second); err != nil {
		t.Fatal(err)
	}
	p.set(func() { p.discoverDelay = 100 * time.Millisecond })
	before := p.discoverCalls.Load()
	wait := expire(s)
	var wg sync.WaitGroup
	for range 10 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			// A stale answer does not wait for the slow source.
			if movies, _, err := homeWithin(s, 50*time.Millisecond); err != nil || len(movies) != 18 {
				t.Errorf("movies=%d err=%v", len(movies), err)
			}
		}()
	}
	wg.Wait()
	wait()
	// 13 buckets and 3 supplement pages for each media type.
	if calls := p.discoverCalls.Load() - before; calls > 19 {
		t.Fatalf("discover calls = %d, want one build", calls)
	}
}

func TestHomeUpcomingColdFailureIsAnError(t *testing.T) {
	movies, series, err := homeWithin(slowService(&slowSource{broken: true}), time.Second)
	if err == nil || len(movies)+len(series) != 0 {
		t.Fatalf("movies=%d series=%d err=%v", len(movies), len(series), err)
	}
}

func TestHomeUpcomingKeepsTheHealthyHalf(t *testing.T) {
	for name, s := range map[string]*Service{
		"discover": slowService(&slowSource{brokenTV: true}),
		"upcoming": func() *Service { s := slowService(&slowSource{brokenTV: true}); s.discover = nil; return s }(),
	} {
		p := s.upcoming.(*slowSource)
		if name == "upcoming" {
			// Without discover only Upcoming is asked, so give it future titles.
			s.upcoming = futureList{p}
		}
		movies, series, err := homeWithin(s, time.Second)
		if err != nil || len(movies) == 0 || len(series) != 0 {
			t.Fatalf("%s: movies=%d series=%d err=%v", name, len(movies), len(series), err)
		}
	}
}

type futureList struct{ *slowSource }

func (p futureList) Upcoming(ctx context.Context, mediaType string, limit int) ([]Suggestion, error) {
	return p.Popular(ctx, mediaType, limit)
}

func TestUpcomingListsAreDatedAndOrdered(t *testing.T) {
	p := &slowSource{bucketItems: true}
	s := slowService(p)
	movies, series, err := homeWithin(s, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	s.upcoming = futureList{p}
	plain, err := s.Upcoming(context.Background(), "movie", 5)
	if err != nil {
		t.Fatal(err)
	}
	for _, list := range [][]Suggestion{movies, series, plain} {
		for i, item := range list {
			if _, err := time.Parse(time.DateOnly, item.ReleaseDate); err != nil {
				t.Fatalf("item %d has no date: %+v", i, item)
			}
			if i > 0 && item.ReleaseDate < list[i-1].ReleaseDate {
				t.Fatalf("out of order: %+v", list)
			}
		}
	}
}

func TestRunStopsBackgroundBuilds(t *testing.T) {
	p := &slowSource{discoverDelay: time.Hour}
	s := slowService(p)
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() { defer close(stopped); s.Run(ctx) }()
	time.Sleep(50 * time.Millisecond)
	cancel()
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not stop the build")
	}
	if p.active.Load() != 0 {
		t.Fatal("upstream calls are still running")
	}
}

// refresh makes the entry stale, starts its rebuild and returns what is cached after it.
func refresh(t *testing.T, s *Service) ([]Suggestion, []Suggestion) {
	t.Helper()
	wait := expire(s)
	if _, _, err := homeWithin(s, time.Second); err != nil {
		t.Fatal(err)
	}
	wait()
	movies, series, err := homeWithin(s, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	return movies, series
}

func TestHomeUpcomingKeepsTheHalfThatFailuresEmptied(t *testing.T) {
	p := &slowSource{}
	s := slowService(p)
	if _, series, err := homeWithin(s, time.Second); err != nil || len(series) != 8 {
		t.Fatalf("series=%d err=%v", len(series), err)
	}
	// So few series calls fail that they are under a quarter of all calls.
	p.set(func() { p.noDetailsTV, p.tvCount = true, 3 })
	movies, series := refresh(t, s)
	if len(movies) != 18 || len(series) != 8 {
		t.Fatalf("movies=%d series=%d", len(movies), len(series))
	}
}

func TestHomeUpcomingIgnoresAnUnneededTopRatedFailure(t *testing.T) {
	p := &slowSource{popularCount: 100}
	s := slowService(p)
	if _, _, err := homeWithin(s, time.Second); err != nil {
		t.Fatal(err)
	}
	// The cached result is good, so only a clean build may replace it.
	p.set(func() { p.noTopRated, p.popularFrom = true, 300 })
	if movies, _ := refresh(t, s); len(movies) != 18 || movies[0].ID < 300 {
		t.Fatalf("cache was not updated: %+v", movies)
	}
}

func TestHomeUpcomingReplacesAnOldResultDespiteAFailingList(t *testing.T) {
	p := &slowSource{}
	s := slowService(p)
	if _, _, err := homeWithin(s, time.Second); err != nil {
		t.Fatal(err)
	}
	p.set(func() { p.noUpcoming, p.popularFrom = true, 300 })
	if movies, _ := refresh(t, s); movies[0].ID >= 300 {
		t.Fatalf("a young good result was replaced: %+v", movies)
	}
	s.home.mu.Lock()
	entry := s.home.entries[18]
	entry.movies.builtAt = entry.movies.builtAt.Add(-homeUpcomingMaxAge)
	s.home.entries[18] = entry
	s.home.mu.Unlock()
	if movies, _ := refresh(t, s); len(movies) != 18 || movies[0].ID < 300 {
		t.Fatalf("an old result was kept: %+v", movies)
	}
}

func TestHomeUpcomingReturnsReadyTitlesBesideASlowOne(t *testing.T) {
	for name, futureUpcoming := range map[string]bool{"supplement": false, "upcoming list": true} {
		p := &slowSource{stuckID: 101}
		s := slowService(p)
		if futureUpcoming {
			s.upcoming = futureList{p}
		}
		movies, series, err := homeWithin(s, 300*time.Millisecond)
		if err != nil || len(movies) < 7 || len(series) < 7 {
			t.Errorf("%s: movies=%d series=%d err=%v", name, len(movies), len(series), err)
		}
		s.home.cancel()
		s.home.wg.Wait()
	}
}

func TestCollectByDetailsPublishesItsOwnCopies(t *testing.T) {
	// The second batch adds nothing; what it publishes is read by others while
	// the caller sorts the returned list.
	p := &slowSource{}
	s := slowService(p)
	candidates := append(p.list("movie", 100, upstreamSlots), p.list("movie", 1, upstreamSlots)...)
	var published []Suggestion
	out := s.collectByDetails(context.Background(), nil, candidates, "movie", 18, &buildHealth{},
		func(items []Suggestion) { published = items },
		func(item Suggestion, _ Details) (Suggestion, bool) { return item, item.ID >= 100 })
	if len(out) != upstreamSlots || len(published) != upstreamSlots {
		t.Fatalf("collected=%d published=%d", len(out), len(published))
	}
	out[0].ID = -1
	if published[0].ID == -1 {
		t.Fatal("the published list shares memory with the returned one")
	}
}

func TestReleasedTitlesDoNotHideFailures(t *testing.T) {
	// 28 checks: 20 titles were already out, 7 failed, one was found.
	health := &buildHealth{}
	health.detailCalls.Store(28)
	health.detailFailures.Store(7)
	if !health.degraded(1) {
		t.Fatal("one title beside seven failures counts as a good result")
	}
	health.detailFailures.Store(1)
	if health.degraded(7) {
		t.Fatal("a single failing title keeps the result from being cached")
	}
}

func TestUpcomingSaysWhenItIsCutShort(t *testing.T) {
	p := &slowSource{detailsDelay: 200 * time.Millisecond}
	s := slowService(p)
	s.upcoming = futureList{p}
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	items, err := s.Upcoming(ctx, "movie", 60)
	if len(items) == 0 || !errors.Is(err, ErrUpcomingIncomplete) {
		t.Fatalf("items=%d err=%v", len(items), err)
	}
}
