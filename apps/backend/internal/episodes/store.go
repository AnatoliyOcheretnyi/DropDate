package episodes

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// querier is satisfied by *sql.DB and *sql.Tx.
type querier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

type storedSeries struct {
	marks           []mark
	row             trackRow
	snapshot        *release.SeriesSummary
	savedTitle      string
	savedPoster     string
	translatedTitle string
	// keptOld holds watchedBeforeRelease, see keepOldMarks.
	keptOld map[string]bool
	// verdict: the user's status for the series hides its finished card.
	verdict bool
}

// loadSeries reads a user's watched marks and tracking rows, for one series or,
// with tmdbID 0, for all of them.
func loadSeries(ctx context.Context, q querier, userID string, tmdbID int) (map[int]*storedSeries, error) {
	out := map[int]*storedSeries{}
	get := func(id int) *storedSeries {
		if out[id] == nil {
			out[id] = &storedSeries{}
		}
		return out[id]
	}
	err := scanRows(ctx, q, func(rows *sql.Rows) error {
		var id int
		var m mark
		if err := rows.Scan(&id, &m.Season, &m.Episode, &m.At); err != nil {
			return err
		}
		s := get(id)
		s.marks = append(s.marks, m)
		return nil
	}, `select tmdb_id,season_number,episode_number,coalesce(watched_at,'epoch') from episode_progress where user_id=$1 and watched and ($2=0 or tmdb_id=$2)`, userID, tmdbID)
	if err != nil {
		return nil, err
	}
	err = scanRows(ctx, q, func(rows *sql.Rows) error {
		var id int
		var status sql.NullString
		var statusAt, positionAt sql.NullTime
		var season, episode, endSeason, endEpisode sql.NullInt32
		var rewatch bool
		var snapshot []byte
		if err := rows.Scan(&id, &status, &statusAt, &season, &episode, &positionAt, &rewatch, &endSeason, &endEpisode, &snapshot); err != nil {
			return err
		}
		s := get(id)
		s.row = trackRow{Status: status.String, StatusAt: statusAt.Time, PositionAt: positionAt.Time, Rewatch: rewatch}
		if season.Valid {
			s.row.Position = &epKey{int(season.Int32), int(episode.Int32)}
		}
		if endSeason.Valid {
			s.row.RewatchEnd = &epKey{int(endSeason.Int32), int(endEpisode.Int32)}
		}
		// The snapshot is a cache: unreadable content counts as absent.
		var meta release.SeriesSummary
		if len(snapshot) > 0 && json.Unmarshal(snapshot, &meta) == nil && !meta.FetchedAt.IsZero() {
			s.snapshot = &meta
		}
		// Decoded apart from the metadata: a row may hold these keys alone.
		var kept struct {
			WatchedBeforeRelease map[string]bool `json:"watchedBeforeRelease"`
		}
		if len(snapshot) > 0 && json.Unmarshal(snapshot, &kept) == nil {
			s.keptOld = kept.WatchedBeforeRelease
		}
		return nil
	}, `select tmdb_id,status,status_at,position_season,position_episode,position_at,rewatch,rewatch_end_season,rewatch_end_episode,series_snapshot from series_tracking where user_id=$1 and ($2=0 or tmdb_id=$2)`, userID, tmdbID)
	if err != nil {
		return nil, err
	}
	return out, nil
}

// loadVerdicts flags the loaded series whose status says the user is done.
func loadVerdicts(ctx context.Context, q querier, userID string, series map[int]*storedSeries) error {
	return scanRows(ctx, q, func(rows *sql.Rows) error {
		var id int
		if err := rows.Scan(&id); err != nil {
			return err
		}
		if s := series[id]; s != nil {
			s.verdict = true
		}
		return nil
	}, `select distinct tmdb_id from saved_titles where user_id=$1 and media_type='tv' and list_type in ('watched','liked','favorite','disliked')`, userID)
}

// keepOldMarks runs before marks from..to of one season are overwritten: it
// remembers in series_tracking which of them were watched before the cutoff,
// because the new watched_at would hide that. Keys are only ever added. It
// writes nothing before the cutoff, by the database clock that sets watched_at.
func (s *Service) keepOldMarks(ctx context.Context, tx *sql.Tx, userID string, tmdbID, season, from, to int) error {
	// Specials never decide whether a series is finished.
	if season < 1 {
		return nil
	}
	_, err := tx.ExecContext(ctx, `insert into series_tracking as t (user_id,tmdb_id,series_snapshot)
select $1::uuid,$2::integer,jsonb_build_object('watchedBeforeRelease',jsonb_object_agg(season_number||':'||episode_number,true))
from episode_progress
where user_id=$1::uuid and tmdb_id=$2::integer and season_number=$3 and episode_number between $4 and $5
and watched and (watched_at is null or watched_at<$6::timestamptz) and now()>=$6::timestamptz
having count(*)>0
on conflict(user_id,tmdb_id) do update set series_snapshot=coalesce(t.series_snapshot,'{}')||jsonb_build_object('watchedBeforeRelease',coalesce(t.series_snapshot->'watchedBeforeRelease','{}')||(excluded.series_snapshot->'watchedBeforeRelease'))`,
		userID, tmdbID, season, from, to, s.cutoff)
	return err
}

// loadTitles fills in the durable titles for the series already loaded.
func loadTitles(ctx context.Context, q querier, userID string, series map[int]*storedSeries) error {
	return scanRows(ctx, q, func(rows *sql.Rows) error {
		var id int
		var title, poster, translated string
		if err := rows.Scan(&id, &title, &poster, &translated); err != nil {
			return err
		}
		if s := series[id]; s != nil {
			s.savedTitle, s.savedPoster, s.translatedTitle = title, poster, translated
		}
		return nil
	}, `with ids as (select tmdb_id from episode_progress where user_id=$1 and watched union select tmdb_id from series_tracking where user_id=$1)
select i.tmdb_id,coalesce(s.title,''),coalesce(s.poster_url,''),coalesce(tr.title,'')
from ids i
left join lateral (select title,poster_url from saved_titles where user_id=$1 and tmdb_id=i.tmdb_id and media_type='tv' order by updated_at desc limit 1) s on true
left join title_translations tr on tr.tmdb_id=i.tmdb_id and tr.media_type='tv' and tr.language='uk'`, userID)
}

func scanRows(ctx context.Context, q querier, scan func(*sql.Rows) error, query string, args ...any) error {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := scan(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

// saveSnapshots caches metadata. It never touches status, position or rewatch,
// and keeps watchedBeforeRelease of the current row version.
func (s *Service) saveSnapshots(ctx context.Context, userID string, snapshots map[int]*release.SeriesSummary) error {
	if len(snapshots) == 0 {
		return nil
	}
	type entry struct {
		ID   int                    `json:"id"`
		Snap *release.SeriesSummary `json:"snap"`
	}
	entries := make([]entry, 0, len(snapshots))
	for id, snapshot := range snapshots {
		entries = append(entries, entry{id, snapshot})
	}
	payload, err := json.Marshal(entries)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `insert into series_tracking as t(user_id,tmdb_id,series_snapshot) select $1,x.id,x.snap from jsonb_to_recordset($2::jsonb) as x(id integer,snap jsonb) order by x.id on conflict(user_id,tmdb_id) do update set series_snapshot=excluded.series_snapshot||case when t.series_snapshot ? 'watchedBeforeRelease' then jsonb_build_object('watchedBeforeRelease',t.series_snapshot->'watchedBeforeRelease') else '{}' end`, userID, string(payload))
	return err
}

// changeTracking applies one status or position change under a row lock. It
// makes no network call, and returns the series as it now is.
func (s *Service) changeTracking(ctx context.Context, userID string, tmdbID int, meta *release.SeriesSummary, change trackingChange) (*storedSeries, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `insert into series_tracking(user_id,tmdb_id) values($1,$2) on conflict(user_id,tmdb_id) do nothing`, userID, tmdbID); err != nil {
		return nil, err
	}
	var now time.Time
	if err = tx.QueryRowContext(ctx, `select now() from series_tracking where user_id=$1 and tmdb_id=$2 for update`, userID, tmdbID).Scan(&now); err != nil {
		return nil, err
	}
	all, err := loadSeries(ctx, tx, userID, tmdbID)
	if err != nil {
		return nil, err
	}
	series := all[tmdbID]
	if series == nil {
		return nil, errors.New("tracking row missing")
	}
	if meta == nil {
		meta = series.snapshot
	}
	next, changed := decide(series.marks, series.row, meta, now, time.Now().UTC(), change)
	if changed {
		var status, statusAt, season, episode, positionAt, endSeason, endEpisode any
		if next.Status != "" {
			status, statusAt = next.Status, next.StatusAt
		}
		if next.Position != nil {
			season, episode, positionAt = next.Position.Season, next.Position.Episode, next.PositionAt
		}
		if next.RewatchEnd != nil {
			endSeason, endEpisode = next.RewatchEnd.Season, next.RewatchEnd.Episode
		}
		if _, err = tx.ExecContext(ctx, `update series_tracking set status=$3,status_at=$4,position_season=$5,position_episode=$6,position_at=$7,rewatch=$8,rewatch_end_season=$9,rewatch_end_episode=$10 where user_id=$1 and tmdb_id=$2`, userID, tmdbID, status, statusAt, season, episode, positionAt, next.Rewatch, endSeason, endEpisode); err != nil {
			return nil, err
		}
		series.row = next
	}
	return series, tx.Commit()
}
