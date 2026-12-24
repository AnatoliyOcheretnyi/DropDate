package episodes

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

type stubProvider struct {
	mu                 sync.Mutex
	calls, active, max int
	hang               bool
	err                error
	meta               map[int]release.SeriesSummary
}

func (s *stubProvider) SeriesSummary(ctx context.Context, id int) (release.SeriesSummary, error) {
	s.mu.Lock()
	s.calls++
	s.active++
	s.max = max(s.max, s.active)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.active--
		s.mu.Unlock()
	}()
	if s.hang {
		<-ctx.Done()
		return release.SeriesSummary{}, ctx.Err()
	}
	if s.err != nil {
		return release.SeriesSummary{}, s.err
	}
	meta, ok := s.meta[id]
	if !ok {
		return release.SeriesSummary{}, release.ErrNotFound
	}
	return meta, nil
}

func (s *stubProvider) SeasonEpisodes(context.Context, int, int) ([]release.Episode, error) {
	return nil, errors.New("down")
}

func TestLoaderBoundsConcurrentCalls(t *testing.T) {
	provider := &stubProvider{hang: true}
	loader := newMetadataLoader(provider)
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	var wg sync.WaitGroup
	for id := 1; id <= 100; id++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if loader.summary(ctx, id, nil) != nil {
				t.Error("expected no metadata")
			}
		}()
	}
	wg.Wait()
	if provider.max != maxTMDBCalls {
		t.Fatalf("peak concurrency = %d", provider.max)
	}
}

func TestLoaderFallbacks(t *testing.T) {
	stale := &release.SeriesSummary{Title: "stored", FetchedAt: time.Now().Add(-48 * time.Hour)}
	down := newMetadataLoader(&stubProvider{err: errors.New("down")})
	if got := down.summary(t.Context(), 1, stale); got != stale {
		t.Fatalf("expected the stale snapshot, got %+v", got)
	}
	provider := &stubProvider{}
	missing := newMetadataLoader(provider)
	missing.summary(t.Context(), 1, nil)
	missing.summary(t.Context(), 1, nil)
	if provider.calls != 1 {
		t.Fatalf("not found should be cached, calls = %d", provider.calls)
	}
	fresh := &release.SeriesSummary{FetchedAt: time.Now()}
	if got := missing.summary(t.Context(), 2, fresh); got != fresh || provider.calls != 1 {
		t.Fatal("a fresh snapshot needs no call")
	}
}

type batchProvider struct{ stubProvider }

func (*batchProvider) SeasonEpisodes(context.Context, int, int) ([]release.Episode, error) {
	today := time.Now().UTC().Format(airDateLayout)
	return []release.Episode{{EpisodeNumber: 1, AirDate: today}, {EpisodeNumber: 2, AirDate: today}}, nil
}

// A season released in one day, with a summary that knows only its first episode.
func TestLoaderOffersBatchReleasedEpisode(t *testing.T) {
	today := time.Now().UTC().Truncate(24 * time.Hour)
	meta := &release.SeriesSummary{
		Status:  "Returning Series",
		Seasons: []release.SeriesSeason{{SeasonNumber: 1, EpisodeCount: 8}, {SeasonNumber: 2, EpisodeCount: 8}},
		Last:    &release.SeriesEpisode{Season: 1, Episode: 8},
		Next:    &release.SeriesEpisode{Season: 2, Episode: 1, AirDate: today.Format(airDateLayout)},
	}
	marks := []mark{{epKey: epKey{2, 1}, At: today}}
	r := newMetadataLoader(&batchProvider{}).resolveWith(t.Context(), 1, marks, trackRow{}, meta)
	if r.Current == nil || *r.Current != (epKey{2, 2}) || r.Availability != availabilityAired {
		t.Fatalf("got %+v %s", r.Current, r.Availability)
	}
}
