package release

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"
)

const (
	defaultCacheTTL = 30 * time.Minute
	cacheVersion    = "v2"
	// maxUpcomingLimit bounds the limit of Upcoming. Mobile asks for 60.
	maxUpcomingLimit = 80
)

// Info описує наступний реліз фільму або серіалу.
type Info struct {
	Title       string    `json:"title"`
	Type        string    `json:"type"`
	NextRelease time.Time `json:"nextRelease"`
	Source      string    `json:"source"`
	PosterURL   string    `json:"posterUrl,omitempty"`
	BackdropURL string    `json:"backdropUrl,omitempty"`
	Status      string    `json:"status"`
}

// Suggestion describes minimal search result.
type Suggestion struct {
	ID          int              `json:"id"`
	Title       string           `json:"title"`
	MediaType   string           `json:"mediaType"`
	Year        string           `json:"year,omitempty"`
	PosterURL   string           `json:"posterUrl,omitempty"`
	Translation *TranslationInfo `json:"translation,omitempty"`
	// ReleaseDate (YYYY-MM-DD) is set only in "coming soon" lists.
	ReleaseDate string `json:"releaseDate,omitempty"`
}

type SearchResults struct {
	Results      []Suggestion `json:"results"`
	Page         int          `json:"page"`
	TotalPages   int          `json:"totalPages"`
	TotalResults int          `json:"totalResults"`
}

type Details struct {
	ID          int              `json:"id"`
	Title       string           `json:"title"`
	MediaType   string           `json:"mediaType"`
	Overview    string           `json:"overview,omitempty"`
	Translation *TranslationInfo `json:"translation,omitempty"`
	Tagline     string           `json:"tagline,omitempty"`
	PosterURL   string           `json:"posterUrl,omitempty"`
	BackdropURL string           `json:"backdropUrl,omitempty"`
	// BackdropLargeURL is the untouched TMDB upload, for full-bleed surfaces
	// like the home hero where the w780 variant visibly falls apart.
	BackdropLargeURL  string                       `json:"backdropLargeUrl,omitempty"`
	Status            string                       `json:"status,omitempty"`
	ReleaseDate       string                       `json:"releaseDate,omitempty"`
	FirstAirDate      string                       `json:"firstAirDate,omitempty"`
	LastAirDate       string                       `json:"lastAirDate,omitempty"`
	NextAirDate       string                       `json:"nextAirDate,omitempty"`
	NextEpisode       string                       `json:"nextEpisodeName,omitempty"`
	NextEpisodeSeason int                          `json:"nextEpisodeSeason,omitempty"`
	NextEpisodeNumber int                          `json:"nextEpisodeNumber,omitempty"`
	LastEpisode       string                       `json:"lastEpisodeName,omitempty"`
	LastEpisodeSeason int                          `json:"lastEpisodeSeason,omitempty"`
	LastEpisodeNumber int                          `json:"lastEpisodeNumber,omitempty"`
	SeasonCount       int                          `json:"seasonCount,omitempty"`
	Seasons           []Season                     `json:"seasons,omitempty"`
	EpisodeCount      int                          `json:"episodeCount,omitempty"`
	Runtime           int                          `json:"runtime,omitempty"`
	Genres            []string                     `json:"genres,omitempty"`
	Networks          []string                     `json:"networks,omitempty"`
	VoteAverage       float64                      `json:"voteAverage,omitempty"`
	VoteCount         int                          `json:"voteCount,omitempty"`
	Popularity        float64                      `json:"popularity,omitempty"`
	Homepage          string                       `json:"homepage,omitempty"`
	OriginCountry     []string                     `json:"originCountry,omitempty"`
	Cast              []CastMember                 `json:"cast,omitempty"`
	Directors         []CrewMember                 `json:"directors,omitempty"`
	WatchProviders    map[string]WatchAvailability `json:"watchProviders,omitempty"`
}
type TranslationInfo struct {
	Fields                      []string `json:"fields"`
	OriginalTitle               string   `json:"originalTitle,omitempty"`
	TitleIsMachineTranslated    bool     `json:"titleIsMachineTranslated"`
	OverviewIsMachineTranslated bool     `json:"overviewIsMachineTranslated"`
}
type Season struct {
	SeasonNumber int    `json:"seasonNumber"`
	Name         string `json:"name"`
	EpisodeCount int    `json:"episodeCount"`
	AirDate      string `json:"airDate,omitempty"`
}

type WatchProvider struct {
	ID      int    `json:"id"`
	Name    string `json:"name"`
	LogoURL string `json:"logoUrl,omitempty"`
}

type WatchAvailability struct {
	Link   string          `json:"link,omitempty"`
	Stream []WatchProvider `json:"stream,omitempty"`
	Free   []WatchProvider `json:"free,omitempty"`
	Rent   []WatchProvider `json:"rent,omitempty"`
	Buy    []WatchProvider `json:"buy,omitempty"`
}

// CastMember is one billed actor on a title.
type CastMember struct {
	TMDBID     int    `json:"tmdbId"`
	Name       string `json:"name"`
	Character  string `json:"character,omitempty"`
	ProfileURL string `json:"profileUrl,omitempty"`
}

// CrewMember is a key crew credit (director for movies, creator for series).
type CrewMember struct {
	TMDBID     int    `json:"tmdbId"`
	Name       string `json:"name"`
	Job        string `json:"job,omitempty"`
	ProfileURL string `json:"profileUrl,omitempty"`
}

var (
	// ErrNotFound повертаємо, коли користувач питає про невідомий тайтл.
	ErrNotFound = errors.New("release not found")
)

// Service об'єднує кілька провайдерів релізів і (опційно) провайдера підказок.
type Service struct {
	providers      []ReleaseProvider
	suggester      SuggestionProvider
	trending       TrendingProvider
	trendingByType TrendingByTypeProvider
	popular        PopularProvider
	topRated       TopRatedProvider
	upcoming       UpcomingProvider
	searcher       SearchProvider
	details        DetailsProvider
	person         PersonProvider
	discover       DiscoverProvider
	seasons        SeasonProvider
	summaries      SeriesSummaryProvider
	logger         *log.Logger

	cache    map[string]cacheEntry
	cacheMu  sync.RWMutex
	cacheTTL time.Duration

	slotsOnce sync.Once
	slots     chan struct{}
	home      homeUpcomingCache

	localDates    UkrainianReleaseProvider
	dates         localDateCache
	pendingTitles PendingTitleProvider
	premieres     premiereCache
}

// LocalizeTitles resolves current display names for persisted list snapshots.
func (s *Service) LocalizeTitles(ctx context.Context, items []Suggestion) []Suggestion {
	if provider, ok := s.suggester.(interface {
		LocalizeTitles(context.Context, []Suggestion) []Suggestion
	}); ok {
		return provider.LocalizeTitles(ctx, items)
	}
	return items
}

// LookupHint описує додаткові підказки для пошуку.
type LookupHint struct {
	TMDBID    int
	MediaType string
	// IDOnly forbids the search by name when the id has no date: that search
	// may answer with another title of the same name.
	IDOnly bool
}

// TrendingProvider повертає список популярних тайтлів (TMDB).
type TrendingProvider interface {
	Trending(ctx context.Context, window string, limit int) ([]Suggestion, error)
}

// TrendingByTypeProvider повертає популярні тайтли за типом.
type TrendingByTypeProvider interface {
	TrendingByType(ctx context.Context, mediaType string, window string, limit int) ([]Suggestion, error)
}

// PopularProvider повертає популярні тайтли за типом.
type PopularProvider interface {
	Popular(ctx context.Context, mediaType string, limit int) ([]Suggestion, error)
}

// TopRatedProvider повертає тайтли з найвищим рейтингом за типом.
type TopRatedProvider interface {
	TopRated(ctx context.Context, mediaType string, limit int) ([]Suggestion, error)
}

// UpcomingProvider повертає найближчі релізи за типом.
type UpcomingProvider interface {
	Upcoming(ctx context.Context, mediaType string, limit int) ([]Suggestion, error)
}

// SearchProvider повертає повний список для пошуку з пагінацією.
type SearchProvider interface {
	Search(ctx context.Context, query string, page int) (SearchResults, error)
}

type DetailsProvider interface {
	Details(ctx context.Context, id int, mediaType string) (Details, error)
	Recommendations(ctx context.Context, id int, mediaType string, limit int) ([]Suggestion, error)
}

type Episode struct {
	EpisodeNumber int     `json:"episodeNumber"`
	Name          string  `json:"name"`
	Overview      string  `json:"overview,omitempty"`
	AirDate       string  `json:"airDate,omitempty"`
	Runtime       int     `json:"runtime,omitempty"`
	StillURL      string  `json:"stillUrl,omitempty"`
	VoteAverage   float64 `json:"voteAverage,omitempty"`
}

type SeasonProvider interface {
	SeasonEpisodes(context.Context, int, int) ([]Episode, error)
}

// SeriesSummary is the light series metadata used by episode tracking. It is
// also stored as a per-user snapshot, hence the JSON tags.
type SeriesSummary struct {
	Title     string         `json:"title"`
	PosterURL string         `json:"posterUrl"`
	Status    string         `json:"status"`
	Seasons   []SeriesSeason `json:"seasons"`
	Last      *SeriesEpisode `json:"last,omitempty"`
	Next      *SeriesEpisode `json:"next,omitempty"`
	FetchedAt time.Time      `json:"fetchedAt"`
}

type SeriesSeason struct {
	SeasonNumber int `json:"seasonNumber"`
	EpisodeCount int `json:"episodeCount"`
}

type SeriesEpisode struct {
	Season  int    `json:"season"`
	Episode int    `json:"episode"`
	AirDate string `json:"airDate,omitempty"`
}

type SeriesSummaryProvider interface {
	SeriesSummary(context.Context, int) (SeriesSummary, error)
}

// DiscoverParams mirrors tmdb.DiscoverParams so callers depend on release, not tmdb.
type DiscoverParams struct {
	MediaType         string
	WithGenres        []int
	GenresMatchAll    bool
	WithoutGenres     []int
	WithKeywords      []int
	WithKeywordGroups [][]int
	WithoutKeywords   []int
	OriginalLanguage  string
	WithOriginCountry []string
	RuntimeLTE        int
	RuntimeGTE        int
	ReleaseDateGTE    string
	ReleaseDateLTE    string
	SortBy            string
	VoteCountGTE      int
	VoteCountLTE      int
	VoteAverageGTE    float64
	WatchRegion       string
	WatchProviders    []int
	CertificationLTE  string
	CertCountry       string
	WithType          string
	WithStatus        string
	Page              int
	Region            string
	WithReleaseType   string
	AirDateGTE        string
	AirDateLTE        string
}

// DiscoverItem is a discover result enriched with rating and genre ids.
type DiscoverItem struct {
	TMDBID     int     `json:"tmdbId"`
	Title      string  `json:"title"`
	MediaType  string  `json:"mediaType"`
	Year       string  `json:"year,omitempty"`
	PosterURL  string  `json:"posterUrl,omitempty"`
	Rating     float64 `json:"rating,omitempty"`
	VoteCount  int     `json:"voteCount,omitempty"`
	Popularity float64 `json:"popularity,omitempty"`
	GenreIDs   []int   `json:"genreIds,omitempty"`
	// Overview is what the title is about — the reranker reads it, the client
	// does not, so it stays out of the JSON the frontend receives.
	Overview string `json:"-"`
	// Only the premiere calendar reads these: /discover and /world must not
	// get new fields through it.
	ReleaseDate     string `json:"-"`
	BackdropURL     string `json:"-"`
	Adult           bool   `json:"-"`
	ForeignOriginal bool   `json:"-"`
	MachineTitle    bool   `json:"-"`
}

// DiscoverProvider runs TMDB /discover queries for movies.
type DiscoverProvider interface {
	Discover(ctx context.Context, p DiscoverParams) ([]DiscoverItem, error)
}

type cacheEntry struct {
	info    Info
	expires time.Time
}

// NewService приймає провайдерів як залежності.
func NewService(providers []ReleaseProvider, suggester SuggestionProvider, logger *log.Logger) *Service {
	if logger == nil {
		logger = log.Default()
	}
	cleanProviders := make([]ReleaseProvider, 0, len(providers))
	for _, provider := range providers {
		if provider != nil {
			cleanProviders = append(cleanProviders, provider)
		}
	}
	return &Service{
		providers: cleanProviders,
		suggester: suggester,
		trending: func() TrendingProvider {
			if t, ok := suggester.(TrendingProvider); ok {
				return t
			}
			return nil
		}(),
		trendingByType: func() TrendingByTypeProvider {
			if t, ok := suggester.(TrendingByTypeProvider); ok {
				return t
			}
			return nil
		}(),
		popular: func() PopularProvider {
			if p, ok := suggester.(PopularProvider); ok {
				return p
			}
			return nil
		}(),
		topRated: func() TopRatedProvider {
			if t, ok := suggester.(TopRatedProvider); ok {
				return t
			}
			return nil
		}(),
		upcoming: func() UpcomingProvider {
			if u, ok := suggester.(UpcomingProvider); ok {
				return u
			}
			return nil
		}(),
		searcher: func() SearchProvider {
			if s, ok := suggester.(SearchProvider); ok {
				return s
			}
			return nil
		}(),
		details: func() DetailsProvider {
			if d, ok := suggester.(DetailsProvider); ok {
				return d
			}
			return nil
		}(),
		person: func() PersonProvider {
			if p, ok := suggester.(PersonProvider); ok {
				return p
			}
			return nil
		}(),
		localDates: func() UkrainianReleaseProvider {
			if d, ok := suggester.(UkrainianReleaseProvider); ok {
				return d
			}
			return nil
		}(),
		pendingTitles: func() PendingTitleProvider {
			if p, ok := suggester.(PendingTitleProvider); ok {
				return p
			}
			return nil
		}(),
		discover: func() DiscoverProvider {
			if d, ok := suggester.(DiscoverProvider); ok {
				return d
			}
			return nil
		}(),
		seasons: func() SeasonProvider {
			if p, ok := suggester.(SeasonProvider); ok {
				return p
			}
			return nil
		}(),
		summaries: func() SeriesSummaryProvider {
			if p, ok := suggester.(SeriesSummaryProvider); ok {
				return p
			}
			return nil
		}(),
		logger:   logger,
		cache:    make(map[string]cacheEntry),
		cacheTTL: defaultCacheTTL,
	}
}

func (s *Service) SeriesSummary(ctx context.Context, id int) (SeriesSummary, error) {
	if s.summaries == nil {
		return SeriesSummary{}, errors.New("series metadata unavailable")
	}
	return s.summaries.SeriesSummary(ctx, id)
}

func (s *Service) SeasonEpisodes(ctx context.Context, tvID, seasonNumber int) ([]Episode, error) {
	if s.seasons == nil {
		return nil, errors.New("season metadata unavailable")
	}
	return s.seasons.SeasonEpisodes(ctx, tvID, seasonNumber)
}

// NextRelease витягує дані з TVMaze і мапить у нашу структуру.
func (s *Service) NextRelease(ctx context.Context, title string, hint *LookupHint) (Info, error) {
	info, err := s.GeneralRelease(ctx, title, hint)
	if err == nil && hint != nil && hint.TMDBID > 0 {
		info = s.infoInCinemas(ctx, hint.TMDBID, info)
	}
	return info, err
}

// GeneralRelease is NextRelease with the general date of a film. A caller with
// several films redates them together with InCinemasAll.
func (s *Service) GeneralRelease(ctx context.Context, title string, hint *LookupHint) (Info, error) {
	start := time.Now()
	key := s.cacheKey(title, hint)
	if info, ok := s.lookupCache(key); ok {
		s.logf("cache hit for %q (took %s)", title, time.Since(start))
		return info, nil
	}

	if hint != nil && hint.TMDBID > 0 {
		if info, err := s.lookupByHint(ctx, title, hint); err == nil {
			s.saveCache(key, info)
			s.logf("tmdb direct hit for %q (took %s)", title, time.Since(start))
			return info, nil
		} else if errors.Is(err, ErrNotFound) && !hint.IDOnly {
			s.logf("tmdb direct miss for %q (hint id=%d), falling back to providers", title, hint.TMDBID)
		} else {
			return Info{}, err
		}
	}

	for _, provider := range s.providers {
		s.logf("%s lookup for %q", provider.Name(), title)
		info, err := provider.NextRelease(ctx, title)
		if err == nil {
			s.logf("%s hit: title=%q type=%s next=%s poster=%t backdrop=%t",
				provider.Name(),
				info.Title,
				info.Type,
				info.NextRelease.Format(time.RFC3339),
				info.PosterURL != "",
				info.BackdropURL != "",
			)
			s.saveCache(key, info)
			s.logf("%s response for %q took %s", provider.Name(), title, time.Since(start))
			return info, nil
		}
		if errors.Is(err, ErrNotFound) {
			s.logf("%s miss for %q", provider.Name(), title)
			continue
		}
		s.logf("%s error for %q: %v", provider.Name(), title, err)
		return Info{}, err
	}

	s.logf("no releases found for %q (took %s)", title, time.Since(start))
	return Info{}, ErrNotFound
}

func (s *Service) logf(format string, args ...any) {
	if s.logger != nil {
		s.logger.Printf(format, args...)
	}
}

// Suggestions returns lightweight TMDB matches.
func (s *Service) Suggestions(ctx context.Context, query string, limit int) ([]Suggestion, error) {
	if s.suggester == nil {
		return []Suggestion{}, nil
	}

	return s.suggester.Suggestions(ctx, query, limit)
}

// Trending повертає популярні тайтли з TMDB.
func (s *Service) Trending(ctx context.Context, window string, limit int) ([]Suggestion, error) {
	if s.trending == nil {
		return []Suggestion{}, nil
	}
	return s.trending.Trending(ctx, window, limit)
}

func (s *Service) TrendingByType(
	ctx context.Context,
	mediaType string,
	window string,
	limit int,
) ([]Suggestion, error) {
	if s.trendingByType == nil {
		return []Suggestion{}, nil
	}
	return s.trendingByType.TrendingByType(ctx, mediaType, window, limit)
}

// Popular повертає популярні тайтли з TMDB.
func (s *Service) Popular(ctx context.Context, mediaType string, limit int) ([]Suggestion, error) {
	if s.popular == nil {
		return []Suggestion{}, nil
	}
	return s.popular.Popular(ctx, mediaType, limit)
}

// Discover повертає фільми з TMDB /discover за заданими фільтрами.
func (s *Service) Discover(ctx context.Context, p DiscoverParams) ([]DiscoverItem, error) {
	if s.discover == nil {
		return []DiscoverItem{}, nil
	}
	return s.discover.Discover(ctx, p)
}

// TopRated повертає тайтли з найвищим рейтингом.
func (s *Service) TopRated(ctx context.Context, mediaType string, limit int) ([]Suggestion, error) {
	if s.topRated == nil {
		return []Suggestion{}, nil
	}
	return s.topRated.TopRated(ctx, mediaType, limit)
}

// Upcoming повертає найближчі релізи за типом, впорядковані за датою.
func (s *Service) Upcoming(ctx context.Context, mediaType string, limit int) ([]Suggestion, error) {
	limit = clampUpcomingLimit(limit)
	health := &buildHealth{}
	out, err := s.upcomingList(ctx, mediaType, limit, health, nil)
	if err != nil {
		return nil, err
	}
	// An empty list because nothing could be checked is a failure, not a result.
	calls := health.detailCalls.Load()
	if len(out) == 0 && (ctx.Err() != nil || calls > 0 && health.detailFailures.Load() == calls) {
		return nil, ErrUpcomingIncomplete
	}
	if len(out) < limit && (ctx.Err() != nil || health.degraded(len(out))) {
		return out, ErrUpcomingIncomplete
	}
	return out, nil
}

// clampUpcomingLimit bounds the limit, which comes from the request and sizes
// the result.
func clampUpcomingLimit(limit int) int {
	if limit <= 0 {
		return 18
	}
	return min(limit, maxUpcomingLimit)
}

func (s *Service) upcomingList(
	ctx context.Context,
	mediaType string,
	limit int,
	health *buildHealth,
	publish func([]Suggestion),
) ([]Suggestion, error) {
	if s.upcoming == nil {
		return []Suggestion{}, nil
	}
	limit = clampUpcomingLimit(limit)
	listLimit := min(limit*4, maxUpcomingLimit)
	results, err := limited(ctx, s, func() ([]Suggestion, error) {
		return s.upcoming.Upcoming(ctx, mediaType, listLimit)
	})
	if err != nil {
		return nil, err
	}
	if s.details == nil {
		if len(results) > limit {
			return results[:limit], nil
		}
		return results, nil
	}

	startToday := startOfToday()
	out := s.collectByDetails(ctx, make([]Suggestion, 0, limit), results, mediaType, limit, health, publish,
		func(item Suggestion, details Details) (Suggestion, bool) {
			// Exclude shows where the new season has already started.
			if mediaType != "movie" && details.LastEpisodeSeason > 0 &&
				details.NextEpisodeSeason == details.LastEpisodeSeason {
				return item, false
			}
			item.ReleaseDate = titleDate(details, mediaType)
			if item.ReleaseDate == "" {
				// Keep if release date missing to avoid empty upcoming lists.
				return item, true
			}
			parsed, err := time.Parse(time.DateOnly, item.ReleaseDate)
			return item, err == nil && !parsed.Before(startToday)
		})
	return sortByReleaseDate(out), nil
}

func isFutureTitle(details Details, mediaType string, startToday time.Time) bool {
	dateSource := ""
	if mediaType == "movie" {
		dateSource = details.ReleaseDate
	} else {
		dateSource = details.NextAirDate
		if dateSource == "" {
			dateSource = details.FirstAirDate
		}
		if details.LastEpisodeSeason > 0 && details.NextEpisodeSeason > 0 && details.NextEpisodeSeason == details.LastEpisodeSeason {
			return false
		}
	}
	if dateSource == "" {
		return false
	}
	parsed, err := time.Parse("2006-01-02", dateSource)
	if err != nil {
		return false
	}
	return !parsed.Before(startToday)
}

// fetchUpcomingBuckets reports every finished bucket to observe, one call at a
// time: the buckets collected so far, or the error.
func (s *Service) fetchUpcomingBuckets(
	ctx context.Context,
	params []DiscoverParams,
	limit int,
	observe ...func([][]DiscoverItem, error),
) [][]DiscoverItem {
	// Preserve country ordering while limiting concurrent upstream requests.
	buckets := make([][]DiscoverItem, len(params))
	perBucket := limit
	if perBucket < 6 {
		perBucket = 6
	}
	jobs := make(chan int, len(params))
	for i := range params {
		jobs <- i
	}
	close(jobs)
	var wg sync.WaitGroup
	var mu sync.Mutex
	// Three for movies and three for series leave room in upstreamSlots for the
	// two plain upcoming lists that are read at the same time.
	for worker := 0; worker < min(3, len(params)); worker++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if ctx.Err() != nil {
					return
				}
				items, err := limited(ctx, s, func() ([]DiscoverItem, error) {
					return s.discover.Discover(ctx, params[i])
				})
				if len(items) > perBucket {
					items = items[:perBucket]
				}
				mu.Lock()
				if err == nil {
					buckets[i] = items
				}
				for _, report := range observe {
					report(buckets, err)
				}
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return buckets
}

func interleaveDiscoverBuckets(buckets [][]DiscoverItem, limit int) []Suggestion {
	out := make([]Suggestion, 0, limit)
	seen := make(map[string]bool, limit)
	for round := 0; len(out) < limit; round++ {
		added := false
		for _, bucket := range buckets {
			if round >= len(bucket) {
				continue
			}
			item := bucket[round]
			key := fmt.Sprintf("%s:%d", item.MediaType, item.TMDBID)
			if seen[key] {
				continue
			}
			seen[key] = true
			out = append(out, Suggestion{
				ID:        item.TMDBID,
				Title:     item.Title,
				MediaType: item.MediaType,
				Year:      item.Year,
				PosterURL: item.PosterURL,
			})
			added = true
			if len(out) >= limit {
				break
			}
		}
		if !added {
			break
		}
	}
	return out
}

func mergeSuggestionsUnique(base []Suggestion, extra []Suggestion, limit int) []Suggestion {
	out := append([]Suggestion(nil), base...)
	seen := make(map[string]bool, len(out))
	for _, item := range out {
		seen[fmt.Sprintf("%s:%d", item.MediaType, item.ID)] = true
	}
	for _, item := range extra {
		if len(out) >= limit {
			break
		}
		key := fmt.Sprintf("%s:%d", item.MediaType, item.ID)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, item)
	}
	return out
}

func clampHomeUpcomingLimit(limit int) int {
	if limit <= 0 {
		return 18
	}
	if limit > 24 {
		return 24
	}
	return limit
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func (s *Service) Search(ctx context.Context, query string, page int) (SearchResults, error) {
	if s.searcher == nil {
		return SearchResults{Results: []Suggestion{}, Page: page}, nil
	}
	return s.searcher.Search(ctx, query, page)
}

func (s *Service) Details(ctx context.Context, id int, mediaType string) (Details, error) {
	if s.details == nil {
		return Details{}, ErrNotFound
	}
	return s.details.Details(ctx, id, mediaType)
}

func (s *Service) Recommendations(
	ctx context.Context,
	id int,
	mediaType string,
	limit int,
) ([]Suggestion, error) {
	if s.details == nil {
		return []Suggestion{}, nil
	}
	return s.details.Recommendations(ctx, id, mediaType, limit)
}

func (s *Service) cacheKey(title string, hint *LookupHint) string {
	base := strings.ToLower(strings.TrimSpace(title))
	if hint != nil && hint.TMDBID > 0 {
		key := fmt.Sprintf("%s#tmdb:%d:%s#%s", base, hint.TMDBID, hint.MediaType, cacheVersion)
		if hint.IDOnly {
			// The other entry may hold a title found by name.
			key += "#id-only"
		}
		return key
	}
	if base == "" {
		return ""
	}
	return fmt.Sprintf("%s#%s", base, cacheVersion)
}

func (s *Service) lookupCache(key string) (Info, bool) {
	if key == "" {
		return Info{}, false
	}
	s.cacheMu.RLock()
	entry, ok := s.cache[key]
	s.cacheMu.RUnlock()
	if !ok || time.Now().After(entry.expires) {
		if ok {
			s.cacheMu.Lock()
			delete(s.cache, key)
			s.cacheMu.Unlock()
		}
		return Info{}, false
	}
	return entry.info, true
}

func (s *Service) saveCache(key string, info Info) {
	if key == "" || s.cacheTTL <= 0 {
		return
	}
	s.cacheMu.Lock()
	s.cache[key] = cacheEntry{
		info:    info,
		expires: time.Now().Add(s.cacheTTL),
	}
	s.cacheMu.Unlock()
}

func (s *Service) ClearCache() {
	s.cacheMu.Lock()
	s.cache = make(map[string]cacheEntry)
	s.cacheMu.Unlock()
}

func (s *Service) lookupByHint(ctx context.Context, title string, hint *LookupHint) (Info, error) {
	if hint == nil || hint.TMDBID <= 0 {
		return Info{}, ErrNotFound
	}

	for _, provider := range s.providers {
		if provider.Name() != "tmdb" {
			continue
		}
		type tmdbDirect interface {
			LookupByID(ctx context.Context, id int, mediaType string) (Info, error)
		}
		directProvider, ok := provider.(tmdbDirect)
		if !ok {
			continue
		}
		info, err := directProvider.LookupByID(ctx, hint.TMDBID, hint.MediaType)
		if err != nil {
			return Info{}, err
		}
		return info, nil
	}

	return Info{}, ErrNotFound
}
