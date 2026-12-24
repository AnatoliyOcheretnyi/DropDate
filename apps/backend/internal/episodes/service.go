package episodes

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"log"
	"slices"
	"sync"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

type Service struct {
	db       *sql.DB
	metadata *metadataLoader
	cutoff   time.Time // finishedCutoff; tests move it
}

// NewService accepts a nil provider: metadata is then unknown.
func NewService(db *sql.DB, provider MetadataProvider) *Service {
	return &Service{db: db, metadata: newMetadataLoader(provider), cutoff: finishedCutoff}
}

type Progress struct {
	SeasonNumber  int        `json:"seasonNumber"`
	EpisodeNumber int        `json:"episodeNumber"`
	Watched       bool       `json:"watched"`
	WatchedAt     *time.Time `json:"watchedAt,omitempty"`
	Rating        *int       `json:"rating,omitempty"`
}

func (s *Service) List(ctx context.Context, userID string, tmdbID int) ([]Progress, error) {
	rows, e := s.db.QueryContext(ctx, `select season_number,episode_number,watched,watched_at,rating from episode_progress where user_id=$1 and tmdb_id=$2 order by season_number,episode_number`, userID, tmdbID)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	var out []Progress
	for rows.Next() {
		var v Progress
		var t sql.NullTime
		var rating sql.NullInt32
		if e := rows.Scan(&v.SeasonNumber, &v.EpisodeNumber, &v.Watched, &t, &rating); e != nil {
			return nil, e
		}
		if t.Valid {
			v.WatchedAt = &t.Time
		}
		if rating.Valid {
			value := int(rating.Int32)
			v.Rating = &value
		}
		out = append(out, v)
	}
	return out, rows.Err()
}
func (s *Service) Rate(ctx context.Context, userID string, tmdbID, season, episode int, rating *int) error {
	if rating != nil && (*rating < 1 || *rating > 10) {
		return errors.New("rating must be between 1 and 10")
	}
	_, e := s.db.ExecContext(ctx, `insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,rating)values($1,$2,$3,$4,false,$5)on conflict(user_id,tmdb_id,season_number,episode_number)do update set rating=excluded.rating,updated_at=now()`, userID, tmdbID, season, episode, rating)
	return e
}
func (s *Service) Set(ctx context.Context, userID string, tmdbID, season, episode int, watched bool) error {
	tx, e := s.db.BeginTx(ctx, nil)
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if e = s.keepOldMarks(ctx, tx, userID, tmdbID, season, episode, episode); e != nil {
		return e
	}
	if _, e = tx.ExecContext(ctx, `insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,watched_at)values($1,$2,$3,$4,$5,case when $5 then now() else null end)on conflict(user_id,tmdb_id,season_number,episode_number)do update set watched=excluded.watched,watched_at=excluded.watched_at,updated_at=now()`, userID, tmdbID, season, episode, watched); e != nil {
		return e
	}
	return tx.Commit()
}

func (s *Service) SetSeason(ctx context.Context, userID string, tmdbID, season, episodeCount int, watched bool) error {
	tx, e := s.db.BeginTx(ctx, nil)
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if e = s.keepOldMarks(ctx, tx, userID, tmdbID, season, 1, episodeCount); e != nil {
		return e
	}
	for ep := 1; ep <= episodeCount; ep++ {
		if _, e = tx.ExecContext(ctx, `insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,watched_at)values($1,$2,$3,$4,$5,case when $5 then now() else null end)on conflict(user_id,tmdb_id,season_number,episode_number)do update set watched=excluded.watched,watched_at=excluded.watched_at,updated_at=now()`, userID, tmdbID, season, ep, watched); e != nil {
			return e
		}
	}
	return tx.Commit()
}

type ContinueItem struct {
	TMDBID        int       `json:"tmdbId"`
	Title         string    `json:"title"`
	PosterURL     string    `json:"posterUrl"`
	SeasonNumber  int       `json:"seasonNumber"`
	EpisodeNumber int       `json:"episodeNumber"`
	UpdatedAt     time.Time `json:"updatedAt"`
	// WatchedCount is what the user has finished in SeasonNumber; EpisodeCount
	// is how long that season runs, 0 when unknown.
	WatchedCount int    `json:"watchedCount"`
	EpisodeCount int    `json:"episodeCount"`
	Availability string `json:"availability,omitempty"`
	AirDate      string `json:"airDate,omitempty"`
	Rewatch      bool   `json:"rewatch,omitempty"`
	// Finished marks a completed series kept for the user to set a status. It
	// points at the last aired episode and appears only when asked for.
	Finished bool `json:"finished,omitempty"`
}

// Tracking is the state of one series for one user.
type Tracking struct {
	InProgress    bool   `json:"inProgress"`
	Completed     bool   `json:"completed"`
	Rewatch       bool   `json:"rewatch"`
	SeasonNumber  *int   `json:"seasonNumber,omitempty"`
	EpisodeNumber *int   `json:"episodeNumber,omitempty"`
	Availability  string `json:"availability,omitempty"`
	AirDate       string `json:"airDate,omitempty"`
}

const placeholderTitle = "Серіал без назви"

// sortContinue puts series whose next episode has not aired after all others and
// finished ones last, newest activity first within each group. Released mobile
// apps show only the first four items. An unknown availability is not a reason to move a series back.
func sortContinue(items []ContinueItem) {
	group := func(item ContinueItem) int {
		switch {
		case item.Finished:
			return 2
		case item.Availability == availabilityUpcoming:
			return 1
		}
		return 0
	}
	slices.SortFunc(items, func(a, b ContinueItem) int {
		return cmp.Or(
			group(a)-group(b),
			b.UpdatedAt.Compare(a.UpdatedAt),
			a.TMDBID-b.TMDBID,
		)
	})
}

// Continue returns every in-progress series in the order of sortContinue. TMDB
// failures degrade items, never remove them or fail the call. With
// includeFinished it also returns series finished after the cutoff that have no
// verdict status yet; TMDB metadata, live or stored, is needed to tell.
func (s *Service) Continue(ctx context.Context, userID string, includeFinished bool) ([]ContinueItem, error) {
	series, err := s.loadAll(ctx, userID, includeFinished)
	if err != nil {
		return nil, err
	}

	enrichCtx, cancel := context.WithTimeout(ctx, enrichTimeout)
	defer cancel()
	var (
		wg      sync.WaitGroup
		mu      sync.Mutex
		out     = []ContinueItem{}
		changed = map[int]*release.SeriesSummary{}
	)
	for id, stored := range series {
		if !candidate(readHistory(stored.marks), stored.row) {
			continue
		}
		wg.Add(1)
		// Owned by this request: every wait inside respects enrichCtx.
		go func() {
			defer wg.Done()
			meta := s.metadata.summary(enrichCtx, id, stored.snapshot)
			r := s.metadata.resolveWith(enrichCtx, id, stored.marks, stored.row, meta)
			mu.Lock()
			defer mu.Unlock()
			if newer(meta, stored.snapshot) {
				changed[id] = meta
			}
			switch {
			case r.InProgress:
				out = append(out, continueItem(id, stored, meta, r))
			case includeFinished && r.Completed && !stored.verdict:
				if item, ok := s.finishedItem(id, stored, meta, r); ok {
					out = append(out, item)
				}
			}
		}()
	}
	wg.Wait()
	sortContinue(out)
	s.cacheSnapshots(ctx, userID, changed)
	return out, nil
}

// loadAll reads one consistent view and closes it before any network call.
func (s *Service) loadAll(ctx context.Context, userID string, withVerdicts bool) (map[int]*storedSeries, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	series, err := loadSeries(ctx, tx, userID, 0)
	if err != nil {
		return nil, err
	}
	if err := loadTitles(ctx, tx, userID, series); err != nil {
		return nil, err
	}
	if withVerdicts {
		if err := loadVerdicts(ctx, tx, userID, series); err != nil {
			return nil, err
		}
	}
	return series, tx.Commit()
}

func newer(meta, stored *release.SeriesSummary) bool {
	return meta != nil && (stored == nil || meta.FetchedAt.After(stored.FetchedAt))
}

// cacheSnapshots is best effort: the response does not depend on it.
func (s *Service) cacheSnapshots(ctx context.Context, userID string, snapshots map[int]*release.SeriesSummary) {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	if err := s.saveSnapshots(ctx, userID, snapshots); err != nil {
		log.Printf("series snapshot save failed: %v", err)
	}
}

func continueItem(id int, stored *storedSeries, meta *release.SeriesSummary, r resolved) ContinueItem {
	var snapshot, fetched release.SeriesSummary
	if stored.snapshot != nil {
		snapshot = *stored.snapshot
	}
	if meta != nil {
		fetched = *meta
	}
	return ContinueItem{
		TMDBID:        id,
		Title:         firstNonEmpty(stored.savedTitle, snapshot.Title, stored.translatedTitle, fetched.Title, placeholderTitle),
		PosterURL:     firstNonEmpty(stored.savedPoster, snapshot.PosterURL, fetched.PosterURL),
		SeasonNumber:  r.Current.Season,
		EpisodeNumber: r.Current.Episode,
		UpdatedAt:     r.UpdatedAt,
		WatchedCount:  r.WatchedCount,
		EpisodeCount:  r.EpisodeCount,
		Availability:  r.Availability,
		AirDate:       r.AirDate,
		Rewatch:       r.Rewatch,
	}
}

// finishedItem builds the card of a completed series, if it was completed after
// the cutoff. It names the last aired episode, never a following one.
func (s *Service) finishedItem(id int, stored *storedSeries, meta *release.SeriesSummary, r resolved) (ContinueItem, bool) {
	c := newCatalog(meta, time.Now().UTC())
	last, ok := c.lastAired()
	if !ok || !c.finishedAfter(readHistory(stored.marks), stored.keptOld, s.cutoff) {
		return ContinueItem{}, false
	}
	item := continueItem(id, stored, meta, resolved{Current: &last, UpdatedAt: r.UpdatedAt, WatchedCount: last.Episode, EpisodeCount: last.Episode})
	item.Finished = true
	return item, true
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// Tracking returns the state of one series.
func (s *Service) Tracking(ctx context.Context, userID string, tmdbID int) (Tracking, error) {
	series, err := loadSeries(ctx, s.db, userID, tmdbID)
	if err != nil {
		return Tracking{}, err
	}
	stored := series[tmdbID]
	if stored == nil {
		stored = &storedSeries{}
	}
	enrichCtx, cancel := context.WithTimeout(ctx, enrichTimeout)
	defer cancel()
	meta := s.metadata.summary(enrichCtx, tmdbID, stored.snapshot)
	r := s.metadata.resolveWith(enrichCtx, tmdbID, stored.marks, stored.row, meta)
	if newer(meta, stored.snapshot) {
		s.cacheSnapshots(ctx, userID, map[int]*release.SeriesSummary{tmdbID: meta})
	}
	return tracking(r), nil
}

// SetInProgress sets or clears the in-progress status by hand.
func (s *Service) SetInProgress(ctx context.Context, userID string, tmdbID int, inProgress bool) (Tracking, error) {
	return s.change(ctx, userID, tmdbID, trackingChange{InProgress: &inProgress})
}

// SetPosition moves the current episode without marking anything.
func (s *Service) SetPosition(ctx context.Context, userID string, tmdbID, season, episode int) (Tracking, error) {
	return s.change(ctx, userID, tmdbID, trackingChange{Position: &epKey{season, episode}})
}

func (s *Service) change(ctx context.Context, userID string, tmdbID int, change trackingChange) (Tracking, error) {
	lookupCtx, cancel := context.WithTimeout(ctx, writeLookupTimeout)
	meta := s.metadata.summary(lookupCtx, tmdbID, nil)
	cancel()
	stored, err := s.changeTracking(ctx, userID, tmdbID, meta, change)
	if err != nil {
		return Tracking{}, err
	}
	if newer(meta, stored.snapshot) {
		s.cacheSnapshots(ctx, userID, map[int]*release.SeriesSummary{tmdbID: meta})
	} else if meta == nil {
		meta = stored.snapshot
	}
	seasonCtx, cancelSeason := context.WithTimeout(ctx, writeLookupTimeout)
	defer cancelSeason()
	return tracking(s.metadata.resolveWith(seasonCtx, tmdbID, stored.marks, stored.row, meta)), nil
}

func tracking(r resolved) Tracking {
	out := Tracking{InProgress: r.InProgress, Completed: r.Completed, Rewatch: r.Rewatch}
	// A finished series has no current episode: the one after its end does not exist.
	if r.Current != nil && !r.Completed {
		season, episode := r.Current.Season, r.Current.Episode
		out.SeasonNumber, out.EpisodeNumber = &season, &episode
		out.Availability, out.AirDate = r.Availability, r.AirDate
	}
	return out
}
