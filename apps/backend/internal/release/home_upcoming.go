package release

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	// upstreamSlots bounds the concurrent upstream requests of all "coming
	// soon" builds together.
	upstreamSlots = 8

	homeUpcomingTTL   = 15 * time.Minute
	homeUpcomingRetry = time.Minute
	// A good result gives way to an incomplete one once it is this old, so a
	// source that keeps failing cannot freeze the cache.
	homeUpcomingMaxAge = 24 * time.Hour
	// A build outlives the request that started it. With empty country buckets
	// and a slow upstream it has been measured at 45 s.
	homeUpcomingBuildTimeout = 90 * time.Second
	// The limit both clients ask /home for, built ahead of the first request.
	homeUpcomingWarmLimit = 18
)

// ErrUpcomingIncomplete means upstream failures or the deadline left a "coming
// soon" list empty or shorter than it should be.
var ErrUpcomingIncomplete = errors.New("upcoming titles are incomplete")

// buildHealth records whether upstream failures left a result incomplete.
type buildHealth struct {
	listFailed                  atomic.Bool
	detailCalls, detailFailures atomic.Int32
}

// A single title that always fails must not keep the whole result from being
// cached, so failed details count only when there is more than one for every four
// titles found. Checks that merely ruled out released titles do not dilute them.
// A title that two lists offer is asked twice and can fail twice, so a short
// result may be retried sooner than needed.
func (h *buildHealth) degraded(found int) bool {
	return h.listFailed.Load() || int(h.detailFailures.Load())*4 > found
}

func (h *buildHealth) add(other *buildHealth) {
	if other.listFailed.Load() {
		h.listFailed.Store(true)
	}
	h.detailCalls.Add(other.detailCalls.Load())
	h.detailFailures.Add(other.detailFailures.Load())
}

type homeHalves struct{ movies, series []Suggestion }

func (h homeHalves) size() int { return len(h.movies) + len(h.series) }

type homeHalf struct {
	items   []Suggestion
	good    bool
	builtAt time.Time
}

// visible copies the items that have not come out since they were built.
func (h homeHalf) visible() []Suggestion {
	return withoutReleased(h.items, h.builtAt.Format(time.DateOnly))
}

// nextHalf picks what to cache after a build. An incomplete result does not
// replace a good or a fuller one, unless that one is too old or has run out.
func nextHalf(previous homeHalf, fresh []Suggestion, degraded bool) homeHalf {
	if degraded {
		kept := len(previous.visible())
		young := time.Since(previous.builtAt) < homeUpcomingMaxAge
		if kept > 0 && (len(fresh) == 0 || young && (previous.good || kept > len(fresh))) {
			return previous
		}
	}
	return homeHalf{items: fresh, good: !degraded, builtAt: time.Now()}
}

type homeEntry struct {
	movies, series homeHalf
	refreshAt      time.Time
}

// homeFlight is one running build. mu guards data until done is closed.
type homeFlight struct {
	done     chan struct{}
	mu       sync.Mutex
	data     homeHalves
	degraded bool
}

func (f *homeFlight) snapshot() homeHalves {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.data
}

type homeUpcomingCache struct {
	mu      sync.Mutex
	entries map[int]homeEntry
	flights map[int]*homeFlight
	stop    context.Context
	cancel  context.CancelFunc
	wg      sync.WaitGroup
}

// init must be called with mu held.
func (c *homeUpcomingCache) init() {
	if c.stop == nil {
		c.entries = map[int]homeEntry{}
		c.flights = map[int]*homeFlight{}
		c.stop, c.cancel = context.WithCancel(context.Background())
	}
}

// Run warms the homepage and premiere caches and, once ctx is cancelled, stops
// the background builds and waits for them.
func (s *Service) Run(ctx context.Context) {
	warmed := make(chan struct{})
	go func() {
		defer close(warmed)
		s.warmPremieres(ctx)
	}()
	if _, _, err := s.HomeUpcoming(ctx, homeUpcomingWarmLimit); err != nil && ctx.Err() == nil {
		s.logf("home upcoming warm-up: %v", err)
	}
	<-ctx.Done()
	s.home.mu.Lock()
	s.home.init()
	s.home.cancel()
	s.home.mu.Unlock()
	s.stopPremieres()
	<-warmed
	s.home.wg.Wait()
	s.premieres.wg.Wait()
}

// HomeUpcoming returns a curated "coming soon" feed for the homepage. Unlike
// raw TMDB upcoming endpoints, it intentionally mixes several origin-country
// buckets so the rail is not dominated by one market.
//
// The last good result is answered at once and refreshed in the background.
// Without one the caller waits as long as ctx allows and gets what has been
// collected by then, while the build goes on and fills the cache.
func (s *Service) HomeUpcoming(ctx context.Context, limit int) ([]Suggestion, []Suggestion, error) {
	limit = clampHomeUpcomingLimit(limit)

	s.home.mu.Lock()
	s.home.init()
	entry, cached := s.home.entries[limit]
	var flight *homeFlight
	if !cached || time.Now().After(entry.refreshAt) {
		flight = s.startHomeBuild(ctx, limit)
	}
	s.home.mu.Unlock()

	if cached {
		return entry.movies.visible(), entry.series.visible(), nil
	}

	select {
	case <-flight.done:
		data := flight.snapshot()
		if flight.degraded && data.size() == 0 {
			return nil, nil, ErrUpcomingIncomplete
		}
		return slices.Clone(data.movies), slices.Clone(data.series), nil
	case <-ctx.Done():
		data := flight.snapshot()
		if data.size() == 0 {
			return nil, nil, ctx.Err()
		}
		return slices.Clone(data.movies), slices.Clone(data.series), nil
	}
}

// startHomeBuild joins the running build for limit or starts one. The caller
// holds home.mu.
func (s *Service) startHomeBuild(requestCtx context.Context, limit int) *homeFlight {
	if flight := s.home.flights[limit]; flight != nil {
		return flight
	}
	flight := &homeFlight{done: make(chan struct{})}
	if s.home.stop.Err() != nil {
		flight.degraded = true
		close(flight.done)
		return flight
	}
	s.home.flights[limit] = flight

	ctx, cancel := context.WithTimeout(context.WithoutCancel(requestCtx), homeUpcomingBuildTimeout)
	unhook := context.AfterFunc(s.home.stop, cancel)
	s.home.wg.Add(1)
	go func() {
		defer s.home.wg.Done()
		defer cancel()
		defer unhook()

		var movieHealth, seriesHealth buildHealth
		s.buildHomeUpcoming(ctx, limit, &movieHealth, &seriesHealth, flight)
		data := flight.snapshot()
		moviesDegraded := movieHealth.degraded(len(data.movies))
		seriesDegraded := seriesHealth.degraded(len(data.series))
		degraded := moviesDegraded || seriesDegraded
		if degraded {
			s.logf("home upcoming incomplete: movies=%d series=%d failed details=%d/%d and %d/%d ctx=%v",
				len(data.movies), len(data.series),
				movieHealth.detailFailures.Load(), movieHealth.detailCalls.Load(),
				seriesHealth.detailFailures.Load(), seriesHealth.detailCalls.Load(), ctx.Err())
		}

		s.home.mu.Lock()
		defer s.home.mu.Unlock()
		previous := s.home.entries[limit]
		entry := homeEntry{
			movies:    nextHalf(previous.movies, data.movies, moviesDegraded),
			series:    nextHalf(previous.series, data.series, seriesDegraded),
			refreshAt: time.Now().Add(homeUpcomingTTL),
		}
		if degraded {
			entry.refreshAt = time.Now().Add(homeUpcomingRetry)
		}
		// A failed first build leaves nothing worth answering with.
		if !degraded || len(entry.movies.items)+len(entry.series.items) > 0 {
			s.home.entries[limit] = entry
		}
		delete(s.home.flights, limit)
		flight.degraded = degraded
		close(flight.done)
	}()
	return flight
}

// buildHomeUpcoming fills flight, movies and series independently so that
// neither spends the other's time.
func (s *Service) buildHomeUpcoming(ctx context.Context, limit int, movieHealth, seriesHealth *buildHealth, flight *homeFlight) {
	now := time.Now().UTC()
	windowStart := now.Format(time.DateOnly)
	windowEnd := now.AddDate(1, 0, 0).Format(time.DateOnly)
	bucket := func(mediaType, country string, votes int, rating float64) DiscoverParams {
		p := DiscoverParams{MediaType: mediaType, ReleaseDateGTE: windowStart, ReleaseDateLTE: windowEnd, SortBy: "popularity.desc", VoteCountGTE: votes, VoteAverageGTE: rating}
		if country != "" {
			p.WithOriginCountry = []string{country}
		}
		return p
	}
	movieBuckets := []DiscoverParams{
		bucket("movie", "", 10, 4.8),
		bucket("movie", "US", 120, 5.8),
		bucket("movie", "GB", 50, 5.8),
		bucket("movie", "JP", 25, 5.5),
		bucket("movie", "KR", 25, 5.5),
		bucket("movie", "FR", 20, 5.4),
		bucket("movie", "ES", 18, 5.4),
		bucket("movie", "IN", 25, 5.3),
	}
	seriesBuckets := []DiscoverParams{
		bucket("tv", "", 8, 4.8),
		bucket("tv", "US", 80, 5.8),
		bucket("tv", "GB", 35, 5.6),
		bucket("tv", "JP", 15, 5.3),
		bucket("tv", "KR", 15, 5.3),
	}
	seriesLimit := limit
	if s.discover != nil {
		seriesLimit = min(limit, 8)
	}

	publish := func(half *[]Suggestion) func([]Suggestion) {
		return func(items []Suggestion) {
			sorted := sortByReleaseDate(slices.Clone(items))
			flight.mu.Lock()
			defer flight.mu.Unlock()
			*half = sorted
		}
	}

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		s.buildUpcomingHalf(ctx, "movie", movieBuckets, limit, limit, movieHealth, publish(&flight.data.movies))
		if ctx.Err() != nil {
			movieHealth.listFailed.Store(true)
		}
	}()
	go func() {
		defer wg.Done()
		s.buildUpcomingHalf(ctx, "tv", seriesBuckets, limit, seriesLimit, seriesHealth, publish(&flight.data.series))
		if ctx.Err() != nil {
			seriesHealth.listFailed.Store(true)
		}
	}()
	wg.Wait()
}

func (s *Service) buildUpcomingHalf(
	ctx context.Context,
	mediaType string,
	params []DiscoverParams,
	bucketLimit, limit int,
	health *buildHealth,
	publish func([]Suggestion),
) {
	// The plain upcoming list is read beside the country buckets, not after
	// them: when every call is slow, a first request has no time for both in turn.
	var mu sync.Mutex
	var fromBuckets, fromList []Suggestion
	show := func(update func()) {
		mu.Lock()
		defer mu.Unlock()
		update()
		publish(mergeSuggestionsUnique(fromBuckets, fromList, limit))
	}

	listCtx, stopList := context.WithCancel(ctx)
	defer stopList()
	var listHealth buildHealth
	var list []Suggestion
	listDone := make(chan struct{})
	go func() {
		defer close(listDone)
		if s.upcoming == nil {
			return
		}
		var err error
		list, err = s.upcomingList(listCtx, mediaType, limit, &listHealth, func(found []Suggestion) {
			show(func() { fromList = found })
		})
		if err != nil {
			listHealth.listFailed.Store(true)
		}
	}()

	var items []Suggestion
	if s.discover != nil {
		buckets := s.fetchUpcomingBuckets(ctx, params, bucketLimit, func(collected [][]DiscoverItem, err error) {
			if err != nil {
				health.listFailed.Store(true)
				return
			}
			show(func() { fromBuckets = interleaveDiscoverBuckets(collected, limit) })
		})
		items = interleaveDiscoverBuckets(buckets, limit)
	}
	needList := len(items) < limit
	if !needList {
		stopList()
	}
	<-listDone
	if needList {
		// Failures of a list that was not needed do not count.
		health.add(&listHealth)
		items = mergeSuggestionsUnique(items, list, limit)
	}
	publish(items)
	if s.discover == nil {
		return
	}
	if len(items) < limit {
		items = s.supplementFutureSuggestions(ctx, items, mediaType, limit, health, publish)
	}
	s.addReleaseDates(ctx, items, mediaType, health)
	if mediaType == "movie" {
		// Ukrainian cinemas may open a film before its general date.
		now := today()
		items = slices.DeleteFunc(items, func(item Suggestion) bool {
			return item.ReleaseDate != "" && item.ReleaseDate < now
		})
	}
	publish(items)
}

func (s *Service) supplementFutureSuggestions(
	ctx context.Context,
	base []Suggestion,
	mediaType string,
	limit int,
	health *buildHealth,
	publish func([]Suggestion),
) []Suggestion {
	if len(base) >= limit || s.details == nil {
		return base
	}

	now := time.Now().UTC()
	windowStart := now.Format(time.DateOnly)
	windowEnd := now.AddDate(1, 0, 0).Format(time.DateOnly)

	// Sources are read at once and joined in their order of preference:
	// three discover pages, then popular, then top rated.
	var sources [5][]Suggestion
	var failed [5]bool
	var wg sync.WaitGroup
	fetch := func(slot int, call func() ([]Suggestion, error)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			items, err := limited(ctx, s, call)
			if err != nil {
				failed[slot] = true
				return
			}
			sources[slot] = items
		}()
	}
	if s.discover != nil {
		for page := 1; page <= 3; page++ {
			fetch(page-1, func() ([]Suggestion, error) {
				found, err := s.discover.Discover(ctx, DiscoverParams{
					MediaType:      mediaType,
					ReleaseDateGTE: windowStart,
					ReleaseDateLTE: windowEnd,
					SortBy:         "popularity.desc",
					Page:           page,
				})
				out := make([]Suggestion, 0, len(found))
				for _, item := range found {
					out = append(out, Suggestion{ID: item.TMDBID, Title: item.Title, MediaType: item.MediaType, Year: item.Year, PosterURL: item.PosterURL})
				}
				return out, err
			})
		}
	}
	if s.popular != nil {
		fetch(3, func() ([]Suggestion, error) { return s.popular.Popular(ctx, mediaType, limit*3) })
	}
	if s.topRated != nil {
		fetch(4, func() ([]Suggestion, error) { return s.topRated.TopRated(ctx, mediaType, limit*3) })
	}
	wg.Wait()

	candidates := slices.Concat(sources[0], sources[1], sources[2], sources[3])
	needTopRated := len(candidates) < limit*5
	if needTopRated {
		candidates = append(candidates, sources[4]...)
	}
	// A failed source matters only if its titles would have been used.
	if slices.Contains(failed[:4], true) || needTopRated && failed[4] {
		health.listFailed.Store(true)
	}
	seen := make(map[string]bool, len(base)+len(candidates))
	for _, item := range base {
		seen[fmt.Sprintf("%s:%d", item.MediaType, item.ID)] = true
	}
	candidates = slices.DeleteFunc(candidates, func(item Suggestion) bool {
		key := fmt.Sprintf("%s:%d", item.MediaType, item.ID)
		duplicate := seen[key]
		seen[key] = true
		return duplicate
	})

	startToday := startOfToday()
	return s.collectByDetails(ctx, slices.Clone(base), candidates, mediaType, limit, health, publish,
		func(item Suggestion, details Details) (Suggestion, bool) {
			item.ReleaseDate = titleDate(details, mediaType)
			return item, isFutureTitle(details, mediaType, startToday)
		})
}

// collectByDetails appends the accepted candidates to out, in their order, until
// it holds limit items. Details are requested in concurrent batches, and publish
// sees the list grow as the answers arrive.
func (s *Service) collectByDetails(
	ctx context.Context,
	out, candidates []Suggestion,
	mediaType string,
	limit int,
	health *buildHealth,
	publish func([]Suggestion),
	accept func(Suggestion, Details) (Suggestion, bool),
) []Suggestion {
	for batch := range slices.Chunk(candidates, upstreamSlots) {
		if len(out) >= limit || ctx.Err() != nil {
			break
		}
		// withAnswered is out plus what the answers so far add to it, always a
		// copy: published lists are read while the caller sorts its own.
		withAnswered := func(results []detailsResult) []Suggestion {
			next := slices.Clone(out)
			for i, result := range results {
				if len(next) >= limit {
					break
				}
				if !result.done || result.err != nil {
					continue
				}
				if item, ok := accept(batch[i], result.details); ok {
					next = append(next, item)
				}
			}
			return next
		}
		var progress func([]detailsResult)
		if publish != nil {
			progress = func(results []detailsResult) { publish(withAnswered(results)) }
		}
		out = withAnswered(s.fetchDetails(ctx, batch, mediaType, health, progress))
	}
	return out
}

type detailsResult struct {
	details Details
	err     error
	done    bool
}

// fetchDetails calls progress, one call at a time, after every answer.
func (s *Service) fetchDetails(
	ctx context.Context,
	items []Suggestion,
	mediaType string,
	health *buildHealth,
	progress func([]detailsResult),
) []detailsResult {
	results := make([]detailsResult, len(items))
	var mu sync.Mutex
	var wg sync.WaitGroup
	for i, item := range items {
		wg.Add(1)
		go func() {
			defer wg.Done()
			details, err := limited(ctx, s, func() (Details, error) {
				return s.details.Details(ctx, item.ID, mediaType)
			})
			health.detailCalls.Add(1)
			if err != nil && !errors.Is(err, ErrNotFound) {
				health.detailFailures.Add(1)
			}
			// Before anyone reads the date, also the partial answers.
			if err == nil && mediaType == "movie" && s.localDates != nil {
				// A lookup that cannot start leaves the general date.
				if date, slotErr := limited(ctx, s, func() (string, error) {
					return s.cinemaDate(ctx, item.ID, details.ReleaseDate), nil
				}); slotErr == nil {
					details.ReleaseDate = date
				}
			}
			mu.Lock()
			defer mu.Unlock()
			results[i] = detailsResult{details, err, true}
			if progress != nil {
				progress(results)
			}
		}()
	}
	wg.Wait()
	return results
}

// addReleaseDates dates the items that came from discover, which carries only a year.
func (s *Service) addReleaseDates(ctx context.Context, items []Suggestion, mediaType string, health *buildHealth) {
	if s.details == nil {
		return
	}
	var undated []Suggestion
	var positions []int
	for i, item := range items {
		if item.ReleaseDate == "" {
			undated = append(undated, item)
			positions = append(positions, i)
		}
	}
	for i, result := range s.fetchDetails(ctx, undated, mediaType, health, nil) {
		if result.err == nil {
			items[positions[i]].ReleaseDate = titleDate(result.details, mediaType)
		}
	}
}

// limited runs an upstream call in one of the shared slots. Nothing starts once
// ctx is done.
func limited[T any](ctx context.Context, s *Service, call func() (T, error)) (T, error) {
	var zero T
	s.slotsOnce.Do(func() { s.slots = make(chan struct{}, upstreamSlots) })
	select {
	case s.slots <- struct{}{}:
	case <-ctx.Done():
		return zero, ctx.Err()
	}
	defer func() { <-s.slots }()
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	return call()
}

// titleDate is the date a title is expected on, or "" when TMDB has none. For
// series the next episode (an upcoming season) wins over the first air date.
func titleDate(details Details, mediaType string) string {
	date := details.ReleaseDate
	if mediaType != "movie" {
		date = details.NextAirDate
		if date == "" {
			date = details.FirstAirDate
		}
	}
	if _, err := time.Parse(time.DateOnly, date); err != nil {
		return ""
	}
	return date
}

// sortByReleaseDate orders items by date in place, undated ones last.
func sortByReleaseDate(items []Suggestion) []Suggestion {
	slices.SortStableFunc(items, func(a, b Suggestion) int {
		if (a.ReleaseDate == "") != (b.ReleaseDate == "") {
			if a.ReleaseDate == "" {
				return 1
			}
			return -1
		}
		return strings.Compare(a.ReleaseDate, b.ReleaseDate)
	})
	return items
}

// withoutReleased copies a cached list, leaving out titles that came out since
// it was built.
func withoutReleased(items []Suggestion, builtOn string) []Suggestion {
	now := today()
	return slices.DeleteFunc(slices.Clone(items), func(item Suggestion) bool {
		return item.ReleaseDate >= builtOn && item.ReleaseDate < now
	})
}

func today() string { return time.Now().Format(time.DateOnly) }

func startOfToday() time.Time {
	now := time.Now()
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
}
