package release

import (
	"context"
	"sync"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/releasestatus"
)

// A film has one premiere date across the site: the day it opens in Ukrainian
// cinemas and, without one, the general TMDB date.

const (
	localDateTTL       = time.Hour
	localDateCacheSize = 2000
	localDateTimeout   = 3 * time.Second
)

type localDate struct {
	date    string
	expires time.Time
}

type localDateCache struct {
	mu      sync.Mutex
	entries map[int]localDate
}

// ukrainianDate answers from the cache that every dated surface shares.
func (s *Service) ukrainianDate(ctx context.Context, id int) (string, error) {
	if date, ok := s.cachedDate(id); ok {
		return date, nil
	}
	return s.askUkrainianDate(ctx, id)
}

func (s *Service) cachedDate(id int) (string, bool) {
	c := &s.dates
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries[id]
	return entry.date, ok && time.Now().Before(entry.expires)
}

// askUkrainianDate asks TMDB and keeps the answer. Failures are not cached. The
// calendar calls it directly: its weeks have a refresh schedule of their own.
func (s *Service) askUkrainianDate(ctx context.Context, id int) (string, error) {
	c := &s.dates
	date, err := s.localDates.UkrainianReleaseDate(ctx, id)
	if err != nil {
		return "", err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = map[int]localDate{}
	}
	for other := range c.entries {
		if len(c.entries) < localDateCacheSize {
			break
		}
		delete(c.entries, other)
	}
	c.entries[id] = localDate{date, time.Now().Add(localDateTTL)}
	return date, nil
}

// cinemaDate is the date to show for a film whose general date is given. A
// failed lookup leaves the general date.
func (s *Service) cinemaDate(ctx context.Context, id int, general string) string {
	if s.localDates == nil || id <= 0 {
		return general
	}
	ctx, cancel := context.WithTimeout(ctx, localDateTimeout)
	defer cancel()
	local, err := s.ukrainianDate(ctx, id)
	if err != nil || local == "" {
		return general
	}
	return local
}

// InCinemas returns details with the premiere date of a film. Details itself
// keeps the general date, which games and statistics compare.
func (s *Service) InCinemas(ctx context.Context, details Details) Details {
	if details.MediaType == "movie" {
		details.ReleaseDate = s.cinemaDate(ctx, details.ID, details.ReleaseDate)
	}
	return details
}

// infoInCinemas does the same for the next release of a film found by its id.
func (s *Service) infoInCinemas(ctx context.Context, id int, info Info) Info {
	if info.Type != "movie" {
		return info
	}
	general := info.NextRelease.Format(time.DateOnly)
	local := s.cinemaDate(ctx, id, general)
	date, err := time.Parse(time.DateOnly, local)
	if err != nil || local == general {
		return info
	}
	info.NextRelease = date
	info.Status = releasestatus.StatusReleased
	if time.Now().Before(date) {
		info.Status = releasestatus.StatusUpcoming
	}
	return info
}

// InCinemasAll redates in place the releases one answer holds, ids[i] naming
// infos[i]. Dates already known are used at once. The lookups run a few at a
// time and share one time limit: a film that does not get its answer in time
// keeps the general date.
func (s *Service) InCinemasAll(ctx context.Context, ids []int, infos []*Info) {
	ctx, cancel := context.WithTimeout(ctx, localDateTimeout)
	defer cancel()
	var wg sync.WaitGroup
	for i, info := range infos {
		if info == nil || info.Type != "movie" {
			continue
		}
		// A known date must not queue behind lookups that hang.
		if _, ok := s.cachedDate(ids[i]); ok {
			*info = s.infoInCinemas(ctx, ids[i], *info)
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			if dated, err := limited(ctx, s, func() (Info, error) {
				return s.infoInCinemas(ctx, ids[i], *info), nil
			}); err == nil {
				*info = dated
			}
		}()
	}
	wg.Wait()
}
