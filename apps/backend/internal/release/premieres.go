package release

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/tmdb"
)

const (
	// premiereCacheSize bounds the cache. A unit is one media type in one week;
	// the window the API allows holds about 126 of them.
	premiereCacheSize = 200
	// premiereSlots bounds the concurrent upstream requests of all premiere
	// builds, apart from those of "coming soon".
	premiereSlots        = 8
	premiereBuilds       = 4
	premiereBuildTimeout = 90 * time.Second
	premiereTTL          = 6 * time.Hour
	// premiereLossyTTL applies to a good result that misses a title.
	premiereLossyTTL = 15 * time.Minute
	premiereRetry    = time.Minute
	premiereMaxAge   = 24 * time.Hour

	premieresPerDay = 6

	// January 2027 had many untranslated results at 2–6. Require a clear
	// margin above that range, while letting small Ukrainian releases through.
	premiereMinPopularity             = 1.0
	premiereUntranslatedMinPopularity = 10.0

	premiereListPages        = 2
	premiereLocalCandidates  = 40
	premiereWorldCandidates  = 24
	premiereSeasonCandidates = 24
	premiereWarmWeeks        = 7

	// The translation budget is shared: 20 requests a minute and 2 slots. One
	// batch every 6 seconds leaves at least half to everyone else.
	premiereTitleInterval = 6 * time.Second
	premiereTitleBatch    = 50
	premiereTitleAttempts = 5
	premiereTitleTimeout  = 30 * time.Second
)

// News, reality (including wrestling), soap and talk shows.
var premiereDailyGenres = []int{10763, 10764, 10766, 10767}

// ErrPremieresUnavailable means that there is nothing to answer with and that
// something could not be collected.
var ErrPremieresUnavailable = errors.New("premieres are unavailable")

// Premiere is a film, a new series or a new season on the day it comes out.
type Premiere struct {
	ID          int     `json:"id"`
	MediaType   string  `json:"mediaType"`
	Title       string  `json:"title"`
	ReleaseDate string  `json:"releaseDate"`
	PosterURL   string  `json:"posterUrl"`
	BackdropURL string  `json:"backdropUrl"`
	Popularity  float64 `json:"popularity"`
	Season      int     `json:"season,omitempty"`
}

// UkrainianReleaseProvider dates a film in Ukrainian cinemas.
type UkrainianReleaseProvider interface {
	UkrainianReleaseDate(ctx context.Context, id int) (string, error)
}

// PendingTitleProvider picks the titles that still wait for a translation,
// without network calls.
type PendingTitleProvider interface {
	PendingMachineTitles(items []Suggestion) []Suggestion
}

type premiereKey struct{ mediaType, monday string }

// premiereUnit is one cached week. items is never changed in place.
type premiereUnit struct {
	items []Premiere
	// good is false when failures left the week incomplete, lossy is true when
	// anything at all is missing because of them.
	good, lossy bool
	builtAt     time.Time
	refreshAt   time.Time
	used        uint64
}

func (u premiereUnit) partial() bool { return !u.good || u.lossy }

// premiereFlight is one running build. unit is read only after done is closed.
type premiereFlight struct {
	done chan struct{}
	unit premiereUnit
}

// premiereTitleJob holds the titles of one unit that wait for a translation.
type premiereTitleJob struct {
	waiting  map[int]bool
	due      time.Time
	attempts int
}

type premiereCache struct {
	mu      sync.Mutex
	entries map[premiereKey]*premiereUnit
	flights map[premiereKey]*premiereFlight
	jobs    map[premiereKey]*premiereTitleJob
	clock   uint64
	stop    context.Context
	cancel  context.CancelFunc
	wg      sync.WaitGroup

	builds, slots chan struct{}
	wake          chan struct{}
	translating   bool

	// Set by tests before the first call.
	titleInterval time.Duration
	titleDelays   []time.Duration
}

// init must be called with mu held.
func (c *premiereCache) init() {
	if c.stop != nil {
		return
	}
	c.entries = map[premiereKey]*premiereUnit{}
	c.flights = map[premiereKey]*premiereFlight{}
	c.jobs = map[premiereKey]*premiereTitleJob{}
	c.stop, c.cancel = context.WithCancel(context.Background())
	c.builds = make(chan struct{}, premiereBuilds)
	c.slots = make(chan struct{}, premiereSlots)
	c.wake = make(chan struct{}, 1)
	if c.titleInterval == 0 {
		c.titleInterval = premiereTitleInterval
	}
	if c.titleDelays == nil {
		c.titleDelays = []time.Duration{time.Minute, 5 * time.Minute, 15 * time.Minute, 15 * time.Minute}
	}
}

func (s *Service) stopPremieres() {
	s.premieres.mu.Lock()
	defer s.premieres.mu.Unlock()
	s.premieres.init()
	s.premieres.cancel()
}

// warmPremieres builds the weeks from the start of the current month, the
// current week first, before anyone asks for them.
func (s *Service) warmPremieres(ctx context.Context) {
	if s.discover == nil || s.localDates == nil {
		return
	}
	for _, monday := range premiereWarmOrder(time.Now()) {
		if ctx.Err() != nil {
			return
		}
		_, partial, err := s.Premieres(ctx, monday, monday.AddDate(0, 0, 6), "all")
		if (err != nil || partial) && ctx.Err() == nil {
			s.logf("premieres warm-up of %s incomplete: %v", monday.Format(time.DateOnly), err)
		}
	}
}

// premiereWarmOrder lists the Mondays to warm: the weeks from the start of the
// current month, beginning with the current one.
func premiereWarmOrder(now time.Time) []time.Time {
	// Midnight UTC: mondayOf keeps the time of day, and the weeks have none.
	today := now.UTC().Truncate(24 * time.Hour)
	first := mondayOf(time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC))
	weeks := make([]time.Time, premiereWarmWeeks)
	for i := range weeks {
		weeks[i] = first.AddDate(0, 0, 7*i)
	}
	current := max(slices.IndexFunc(weeks, mondayOf(today).Equal), 0)
	return slices.Concat(weeks[current:], weeks[:current])
}

func mondayOf(day time.Time) time.Time {
	return day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
}

// Premieres lists what comes out from one day to another, both included, by date
// and then popularity. mediaType is "movie", "tv" or "all". partial means that
// failures or the deadline of ctx left something out.
//
// Cached weeks are answered at once and refreshed in the background. A missing
// week is waited for as long as ctx allows, while its build goes on.
func (s *Service) Premieres(ctx context.Context, from, to time.Time, mediaType string) ([]Premiere, bool, error) {
	if s.discover == nil {
		return nil, false, ErrPremieresUnavailable
	}
	mediaTypes := []string{mediaType}
	if mediaType == "all" {
		mediaTypes = []string{"movie", "tv"}
	}

	c := &s.premieres
	var units []premiereUnit
	waiting := map[premiereKey]*premiereFlight{}
	c.mu.Lock()
	c.init()
	for monday := mondayOf(from); !monday.After(to); monday = monday.AddDate(0, 0, 7) {
		for _, kind := range mediaTypes {
			key := premiereKey{kind, monday.Format(time.DateOnly)}
			entry := c.entries[key]
			if entry == nil {
				waiting[key] = s.startPremiereBuild(ctx, key)
				continue
			}
			c.clock++
			entry.used = c.clock
			units = append(units, *entry)
			if time.Now().After(entry.refreshAt) {
				s.startPremiereBuild(ctx, key)
			}
		}
	}
	c.mu.Unlock()

	partial := false
	for key, flight := range waiting {
		select {
		case <-flight.done:
		case <-ctx.Done():
			// A build that has finished by now still counts.
			select {
			case <-flight.done:
			default:
				partial = true
				continue
			}
		}
		// The cache may hold translated titles or an older complete week.
		c.mu.Lock()
		unit := flight.unit
		if entry := c.entries[key]; entry != nil {
			unit = *entry
		}
		c.mu.Unlock()
		units = append(units, unit)
	}

	start, end := from.Format(time.DateOnly), to.Format(time.DateOnly)
	items := []Premiere{}
	for _, unit := range units {
		partial = partial || unit.partial()
		for _, item := range unit.items {
			if item.ReleaseDate >= start && item.ReleaseDate <= end {
				items = append(items, item)
			}
		}
	}
	items = arrangePremieres(items)
	if len(items) == 0 && partial {
		return nil, false, ErrPremieresUnavailable
	}
	return items, partial, nil
}

// arrangePremieres orders items in place, drops repeats and keeps the most
// popular of each day.
func arrangePremieres(items []Premiere) []Premiere {
	slices.SortFunc(items, func(a, b Premiere) int {
		return cmp.Or(
			cmp.Compare(a.ReleaseDate, b.ReleaseDate),
			cmp.Compare(b.Popularity, a.Popularity),
			cmp.Compare(a.MediaType, b.MediaType),
			cmp.Compare(a.ID, b.ID),
			cmp.Compare(a.Season, b.Season),
		)
	})
	type identity struct {
		mediaType  string
		id, season int
	}
	seen := make(map[identity]bool, len(items))
	perDay := map[string]int{}
	out := items[:0]
	for _, item := range items {
		key := identity{item.MediaType, item.ID, item.Season}
		if seen[key] || perDay[item.ReleaseDate] >= premieresPerDay {
			continue
		}
		seen[key] = true
		perDay[item.ReleaseDate]++
		out = append(out, item)
	}
	return out
}

// startPremiereBuild joins the running build of a week or starts one. The caller
// holds premieres.mu.
func (s *Service) startPremiereBuild(requestCtx context.Context, key premiereKey) *premiereFlight {
	c := &s.premieres
	if flight := c.flights[key]; flight != nil {
		return flight
	}
	flight := &premiereFlight{done: make(chan struct{})}
	if c.stop.Err() != nil {
		close(flight.done)
		return flight
	}
	c.flights[key] = flight
	c.wg.Add(1)
	base := context.WithoutCancel(requestCtx)
	go func() {
		defer c.wg.Done()
		select {
		case c.builds <- struct{}{}:
		case <-c.stop.Done():
			s.finishPremiereBuild(key, flight, premiereUnit{})
			return
		}
		defer func() { <-c.builds }()
		// The time limit starts here, not while the build waits for its turn.
		ctx, cancel := context.WithTimeout(base, premiereBuildTimeout)
		defer cancel()
		defer context.AfterFunc(c.stop, cancel)()
		s.finishPremiereBuild(key, flight, s.buildPremiereUnit(tmdb.WithoutMachineTranslation(ctx), key))
	}()
	return flight
}

// finishPremiereBuild caches a built week. An incomplete one does not replace a
// good or a fuller one, unless that one is too old.
func (s *Service) finishPremiereBuild(key premiereKey, flight *premiereFlight, unit premiereUnit) {
	var pending map[int]bool
	if s.pendingTitles != nil && len(unit.items) > 0 {
		for _, item := range s.pendingTitles.PendingMachineTitles(premiereSuggestions(unit.items)) {
			if pending == nil {
				pending = map[int]bool{}
			}
			pending[item.ID] = true
		}
	}

	c := &s.premieres
	c.mu.Lock()
	defer c.mu.Unlock()
	defer close(flight.done)
	delete(c.flights, key)
	flight.unit = unit

	now := time.Now()
	previous := c.entries[key]
	if !unit.good && previous != nil {
		young := now.Sub(previous.builtAt) < premiereMaxAge
		kept := len(previous.items)
		if kept > 0 && (len(unit.items) == 0 || young && (previous.good || kept > len(unit.items))) {
			previous.refreshAt = now.Add(premiereRetry)
			return
		}
	}
	// A failed first build leaves nothing worth keeping.
	if !unit.good && len(unit.items) == 0 {
		if previous != nil {
			previous.refreshAt = now.Add(premiereRetry)
		}
		return
	}

	c.clock++
	unit.used = c.clock
	c.entries[key] = &unit
	c.evict()
	delete(c.jobs, key)
	if pending == nil || c.stop.Err() != nil {
		return
	}
	c.jobs[key] = &premiereTitleJob{waiting: pending, due: now}
	if !c.translating {
		c.translating = true
		c.wg.Add(1)
		go s.translatePremiereTitles()
	}
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

// evict drops the least recently used weeks over the limit. mu is held.
func (c *premiereCache) evict() {
	for len(c.entries) > premiereCacheSize {
		var oldest premiereKey
		used := c.clock + 1
		for key, entry := range c.entries {
			if entry.used < used {
				oldest, used = key, entry.used
			}
		}
		delete(c.entries, oldest)
		delete(c.jobs, oldest)
	}
}

func premiereSuggestions(items []Premiere) []Suggestion {
	out := make([]Suggestion, len(items))
	for i, item := range items {
		out[i] = Suggestion{ID: item.ID, MediaType: item.MediaType, Title: item.Title}
	}
	return out
}

// translatePremiereTitles is the one background translator of the calendar. It
// runs until the service stops.
func (s *Service) translatePremiereTitles() {
	c := &s.premieres
	defer c.wg.Done()
	var last time.Time
	for c.stop.Err() == nil {
		var key premiereKey
		var job *premiereTitleJob
		var batchable []Premiere
		c.mu.Lock()
		for candidateKey, candidate := range c.jobs {
			if job == nil || candidate.due.Before(job.due) {
				key, job = candidateKey, candidate
			}
		}
		var wait time.Duration
		if job != nil {
			wait = time.Until(job.due)
			if entry := c.entries[key]; entry != nil {
				for _, item := range entry.items {
					if job.waiting[item.ID] {
						batchable = append(batchable, item)
					}
				}
			}
		}
		c.mu.Unlock()

		if job == nil {
			select {
			case <-c.wake:
			case <-c.stop.Done():
			}
			continue
		}
		if wait > 0 {
			timer := time.NewTimer(wait)
			select {
			case <-timer.C:
			case <-c.wake:
			case <-c.stop.Done():
			}
			timer.Stop()
			continue
		}

		for batch := range slices.Chunk(premiereSuggestions(batchable), premiereTitleBatch) {
			select {
			case <-time.After(time.Until(last.Add(c.titleInterval))):
			case <-c.stop.Done():
				return
			}
			last = time.Now()
			ctx, cancel := context.WithTimeout(c.stop, premiereTitleTimeout)
			translated := s.LocalizeTitles(ctx, batch)
			cancel()
			s.applyPremiereTitles(key, job, batch, translated)
		}

		c.mu.Lock()
		// A newer build of the week brings a job of its own.
		if c.jobs[key] == job {
			job.attempts++
			if len(batchable) == 0 || len(job.waiting) == 0 || job.attempts >= premiereTitleAttempts {
				delete(c.jobs, key)
			} else {
				job.due = time.Now().Add(c.titleDelays[min(job.attempts, len(c.titleDelays))-1])
			}
		}
		c.mu.Unlock()
	}
}

// applyPremiereTitles puts new names on the cached week as it is now, in a copy:
// readers hold the old slice.
func (s *Service) applyPremiereTitles(key premiereKey, job *premiereTitleJob, before, after []Suggestion) {
	names := map[int]string{}
	for i, item := range after {
		if i < len(before) && item.Title != "" && item.Title != before[i].Title {
			names[item.ID] = item.Title
		}
	}
	c := &s.premieres
	c.mu.Lock()
	defer c.mu.Unlock()
	entry := c.entries[key]
	if entry == nil || len(names) == 0 {
		return
	}
	items := slices.Clone(entry.items)
	for i, item := range items {
		if name, ok := names[item.ID]; ok {
			items[i].Title = name
		}
	}
	entry.items = items
	for id := range names {
		delete(job.waiting, id)
	}
}

// premiereCall runs an upstream call in one of the premiere slots.
func premiereCall[T any](ctx context.Context, s *Service, call func() (T, error)) (T, error) {
	var zero T
	select {
	case s.premieres.slots <- struct{}{}:
	case <-ctx.Done():
		return zero, ctx.Err()
	}
	defer func() { <-s.premieres.slots }()
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	return call()
}

// premiereLists reads the pages of every query. found has one list per query.
func (s *Service) premiereLists(ctx context.Context, failed *atomic.Bool, queries ...DiscoverParams) [][]DiscoverItem {
	pages := make([][]DiscoverItem, len(queries)*premiereListPages)
	var wg sync.WaitGroup
	for i := range pages {
		wg.Add(1)
		go func() {
			defer wg.Done()
			params := queries[i/premiereListPages]
			params.Page = i%premiereListPages + 1
			params.SortBy = "popularity.desc"
			items, err := premiereCall(ctx, s, func() ([]DiscoverItem, error) { return s.discover.Discover(ctx, params) })
			if err != nil {
				failed.Store(true)
				s.logf("premieres list %s %s: %v", params.MediaType, params.ReleaseDateGTE+params.AirDateGTE, err)
				return
			}
			pages[i] = items
		}()
	}
	wg.Wait()
	found := make([][]DiscoverItem, len(queries))
	for i := range found {
		found[i] = slices.Concat(pages[i*premiereListPages : (i+1)*premiereListPages]...)
	}
	return found
}

// premiereChecks asks about every title and asks once more, after all of them,
// where that failed. ok marks the answers; a title TMDB does not know is not a
// failure.
func premiereChecks[T any](ctx context.Context, s *Service, items []DiscoverItem, call func(id int) (T, error)) (results []T, ok []bool, failures int) {
	results = make([]T, len(items))
	errs := make([]error, len(items))
	ask := func(indexes []int) {
		var wg sync.WaitGroup
		for _, i := range indexes {
			wg.Add(1)
			go func() {
				defer wg.Done()
				results[i], errs[i] = premiereCall(ctx, s, func() (T, error) { return call(items[i].TMDBID) })
			}()
		}
		wg.Wait()
	}
	failed := func() (out []int) {
		for i, err := range errs {
			if err != nil && !errors.Is(err, ErrNotFound) {
				out = append(out, i)
			}
		}
		return out
	}
	all := make([]int, len(items))
	for i := range all {
		all[i] = i
	}
	ask(all)
	if again := failed(); len(again) > 0 && ctx.Err() == nil {
		ask(again)
	}
	ok = make([]bool, len(items))
	for i, err := range errs {
		ok[i] = err == nil
	}
	if last := failed(); len(last) > 0 {
		failures = len(last)
		s.logf("premieres: %d of %d title checks failed: %v", failures, len(items), errs[last[0]])
	}
	return results, ok, failures
}

// premiereCandidates keeps the titles that can be shown and are not in seen,
// the most popular first, at most limit of them. It adds them to seen.
func premiereCandidates(items []DiscoverItem, seen map[int]bool, limit int) []DiscoverItem {
	sorted := slices.Clone(items)
	slices.SortStableFunc(sorted, func(a, b DiscoverItem) int { return cmp.Compare(b.Popularity, a.Popularity) })
	var out []DiscoverItem
	for _, item := range sorted {
		if len(out) >= limit {
			break
		}
		if item.Title == "" || item.PosterURL == "" || seen[item.TMDBID] || item.Adult {
			continue
		}
		if slices.ContainsFunc(item.GenreIDs, func(id int) bool {
			return slices.Contains(premiereDailyGenres, id)
		}) {
			continue
		}
		minimum := premiereMinPopularity
		if item.MachineTitle || item.ForeignOriginal || !tmdb.LikelyUkrainianTitle(item.Title) {
			minimum = premiereUntranslatedMinPopularity
		}
		if item.Popularity < minimum {
			continue
		}
		seen[item.TMDBID] = true
		out = append(out, item)
	}
	return out
}

func premiereOf(item DiscoverItem, mediaType, date string, season int) Premiere {
	return Premiere{
		ID:          item.TMDBID,
		MediaType:   mediaType,
		Title:       item.Title,
		ReleaseDate: date,
		PosterURL:   item.PosterURL,
		BackdropURL: item.BackdropURL,
		Popularity:  item.Popularity,
		Season:      season,
	}
}

type premiereWeek struct{ first, last string }

func (w premiereWeek) holds(date string) bool {
	_, err := time.Parse(time.DateOnly, date)
	return err == nil && date >= w.first && date <= w.last
}

// premiereLosses counts what one search found and what it lost to failures.
type premiereLosses struct{ found, failures int }

func (s *Service) buildPremiereUnit(ctx context.Context, key premiereKey) premiereUnit {
	monday, err := time.Parse(time.DateOnly, key.monday)
	if err != nil {
		return premiereUnit{}
	}
	week := premiereWeek{key.monday, monday.AddDate(0, 0, 6).Format(time.DateOnly)}
	var listFailed atomic.Bool
	var items []Premiere
	var losses premiereLosses
	if key.mediaType == "movie" {
		items, losses = s.moviePremieres(ctx, week, &listFailed)
	} else {
		items, losses = s.seriesPremieres(ctx, week, &listFailed)
	}
	// The same rule as buildHealth.degraded.
	degraded := listFailed.Load() || ctx.Err() != nil || losses.failures*4 > losses.found
	if degraded {
		s.logf("premieres %s of %s incomplete: titles=%d failed checks=%d list failed=%v ctx=%v",
			key.mediaType, key.monday, len(items), losses.failures, listFailed.Load(), ctx.Err())
	}
	now := time.Now()
	unit := premiereUnit{
		items:     arrangePremieres(items),
		good:      !degraded,
		lossy:     degraded || losses.failures > 0,
		builtAt:   now,
		refreshAt: now.Add(premiereTTL),
	}
	switch {
	case degraded:
		unit.refreshAt = now.Add(premiereRetry)
	case unit.lossy:
		unit.refreshAt = now.Add(premiereLossyTTL)
	}
	return unit
}

// moviePremieres dates films by their Ukrainian cinema release and, without one,
// by the world date.
func (s *Service) moviePremieres(ctx context.Context, week premiereWeek, listFailed *atomic.Bool) ([]Premiere, premiereLosses) {
	lists := s.premiereLists(ctx, listFailed,
		DiscoverParams{MediaType: "movie", Region: "UA", WithReleaseType: "3|2", ReleaseDateGTE: week.first, ReleaseDateLTE: week.last},
		DiscoverParams{MediaType: "movie", ReleaseDateGTE: week.first, ReleaseDateLTE: week.last},
	)
	local, world := lists[0], lists[1]
	worldDates := map[int]string{}
	for _, item := range world {
		worldDates[item.TMDBID] = item.ReleaseDate
	}
	seen := map[int]bool{}
	candidates := premiereCandidates(local, seen, premiereLocalCandidates)
	for _, item := range local {
		seen[item.TMDBID] = true
	}
	candidates = append(candidates, premiereCandidates(world, seen, premiereWorldCandidates)...)

	dates := make([]string, len(candidates))
	answered := make([]bool, len(candidates))
	failures := 0
	if s.localDates == nil {
		for i := range answered {
			answered[i] = true
		}
	} else {
		dates, answered, failures = premiereChecks(ctx, s, candidates, func(id int) (string, error) {
			return s.localDates.UkrainianReleaseDate(ctx, id)
		})
	}

	var items []Premiere
	for i, item := range candidates {
		if !answered[i] {
			continue
		}
		date := dates[i]
		if date == "" {
			date = worldDates[item.TMDBID]
			if !week.holds(date) {
				s.logf("premieres: movie %d has no Ukrainian date and no world date in the week of %s", item.TMDBID, week.first)
			}
		}
		if week.holds(date) {
			items = append(items, premiereOf(item, "movie", date, 0))
		}
	}
	return items, premiereLosses{len(items), failures}
}

// seriesPremieres lists new series and new seasons. The losses are those of the
// season search alone.
func (s *Service) seriesPremieres(ctx context.Context, week premiereWeek, listFailed *atomic.Bool) ([]Premiere, premiereLosses) {
	lists := s.premiereLists(ctx, listFailed,
		DiscoverParams{MediaType: "tv", ReleaseDateGTE: week.first, ReleaseDateLTE: week.last, WithoutGenres: premiereDailyGenres},
		DiscoverParams{MediaType: "tv", AirDateGTE: week.first, AirDateLTE: week.last, WithoutGenres: premiereDailyGenres},
	)
	var items []Premiere
	seen := map[int]bool{}
	for _, item := range premiereCandidates(lists[0], seen, len(lists[0])) {
		if week.holds(item.ReleaseDate) {
			items = append(items, premiereOf(item, "tv", item.ReleaseDate, 0))
		}
	}
	if s.details == nil {
		return items, premiereLosses{}
	}
	for _, item := range lists[0] {
		seen[item.TMDBID] = true
	}
	candidates := premiereCandidates(lists[1], seen, premiereSeasonCandidates)
	details, answered, failures := premiereChecks(ctx, s, candidates, func(id int) (Details, error) {
		return s.details.Details(ctx, id, "tv")
	})
	seasons := 0
	for i, item := range candidates {
		if !answered[i] {
			continue
		}
		for _, season := range details[i].Seasons {
			if season.SeasonNumber >= 2 && week.holds(season.AirDate) {
				items = append(items, premiereOf(item, "tv", season.AirDate, season.SeasonNumber))
				seasons++
			}
		}
	}
	if failures > 0 {
		s.logf("premieres: season search of %s found %d, %d checks failed", week.first, seasons, failures)
	}
	return items, premiereLosses{seasons, failures}
}
