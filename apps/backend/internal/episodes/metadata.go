package episodes

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// MetadataProvider is the slice of the release service tracking needs.
type MetadataProvider interface {
	SeriesSummary(ctx context.Context, id int) (release.SeriesSummary, error)
	SeasonEpisodes(ctx context.Context, id, season int) ([]release.Episode, error)
}

const (
	// The request context allows 10 s, inside the 15 s write timeout.
	enrichTimeout      = 5 * time.Second
	writeLookupTimeout = 2500 * time.Millisecond
	tmdbCallTimeout    = 3 * time.Second
	maxTMDBCalls       = 8 // shared by all requests
	runningFreshness   = 30 * time.Minute
	endedFreshness     = 24 * time.Hour
	notFoundFreshness  = 10 * time.Minute
	cacheLimit         = 5000
)

type seasonKey struct{ id, season int }

type seasonEntry struct {
	items []release.Episode
	at    time.Time
}

type metadataLoader struct {
	provider MetadataProvider
	sem      chan struct{}

	mu        sync.Mutex
	summaries map[int]release.SeriesSummary
	missing   map[int]time.Time
	seasons   map[seasonKey]seasonEntry
}

func newMetadataLoader(provider MetadataProvider) *metadataLoader {
	return &metadataLoader{
		provider:  provider,
		sem:       make(chan struct{}, maxTMDBCalls),
		summaries: map[int]release.SeriesSummary{},
		missing:   map[int]time.Time{},
		seasons:   map[seasonKey]seasonEntry{},
	}
}

func fresh(s *release.SeriesSummary) bool {
	ttl := runningFreshness
	if strings.EqualFold(s.Status, "Ended") || strings.EqualFold(s.Status, "Canceled") {
		ttl = endedFreshness
	}
	return time.Since(s.FetchedAt) < ttl
}

// put stores a value, evicting an arbitrary entry when the cache is full.
func put[K comparable, V any](m map[K]V, key K, value V) {
	if _, ok := m[key]; !ok && len(m) >= cacheLimit {
		for k := range m {
			delete(m, k)
			break
		}
	}
	m[key] = value
}

// call runs one provider call under the shared limit and the per-call timeout.
func (l *metadataLoader) call(ctx context.Context, fn func(context.Context) error) error {
	select {
	case l.sem <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-l.sem }()
	if err := ctx.Err(); err != nil {
		return err
	}
	callCtx, cancel := context.WithTimeout(ctx, tmdbCallTimeout)
	defer cancel()
	return fn(callCtx)
}

// summary returns a fresh memory or stored snapshot, else TMDB, else the newest
// stale snapshot, else nil. It never fails: missing metadata is a valid answer.
func (l *metadataLoader) summary(ctx context.Context, id int, stored *release.SeriesSummary) *release.SeriesSummary {
	best := stored
	l.mu.Lock()
	if cached, ok := l.summaries[id]; ok && (best == nil || cached.FetchedAt.After(best.FetchedAt)) {
		best = &cached
	}
	notFoundAt := l.missing[id]
	l.mu.Unlock()
	if (best != nil && fresh(best)) || l.provider == nil || time.Since(notFoundAt) < notFoundFreshness {
		return best
	}
	var got release.SeriesSummary
	err := l.call(ctx, func(ctx context.Context) (err error) {
		got, err = l.provider.SeriesSummary(ctx, id)
		return err
	})
	l.mu.Lock()
	defer l.mu.Unlock()
	if err != nil {
		if errors.Is(err, release.ErrNotFound) {
			put(l.missing, id, time.Now())
		}
		return best
	}
	got.FetchedAt = time.Now().UTC()
	put(l.summaries, id, got)
	return &got
}

func (l *metadataLoader) season(ctx context.Context, id, season int) ([]release.Episode, error) {
	key := seasonKey{id, season}
	l.mu.Lock()
	cached, ok := l.seasons[key]
	l.mu.Unlock()
	if ok && time.Since(cached.at) < runningFreshness {
		return cached.items, nil
	}
	if l.provider == nil {
		return nil, errors.New("season metadata unavailable")
	}
	var items []release.Episode
	err := l.call(ctx, func(ctx context.Context) (err error) {
		items, err = l.provider.SeasonEpisodes(ctx, id, season)
		return err
	})
	if err != nil {
		return nil, err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	put(l.seasons, key, seasonEntry{items, time.Now()})
	return items, nil
}

// resolveWith resolves a series and fetches season episodes when required.
func (l *metadataLoader) resolveWith(ctx context.Context, id int, marks []mark, row trackRow, meta *release.SeriesSummary) resolved {
	today := time.Now().UTC()
	r := resolve(marks, row, meta, today)
	if r.needsSeason {
		items, err := l.season(ctx, id, r.Current.Season)
		r.applySeason(items, err, today)
	}
	return r
}
