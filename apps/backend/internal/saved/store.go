package saved

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

var ErrInvalidMediaType = errors.New("invalid media type")

type Store struct {
	db *sql.DB
}

func NewStore(db *sql.DB) *Store {
	return &Store{db: db}
}

type Title struct {
	ID             string
	UserID         string
	TMDBID         int
	MediaType      string
	Title          string
	NextRelease    *time.Time
	Status         string
	PosterURL      string
	BackdropURL    string
	ListTypes      []string
	UserRating     *int
	WatchCount     int
	LastWatched    *time.Time
	RuntimeMinutes *int
	EpisodeCount   *int
	TMDBRating     *float64
	Genres         []string
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

type FollowItem struct {
	UserID      string
	TMDBID      int
	MediaType   string
	Title       string
	PosterURL   string
	BackdropURL string
}

type UpsertInput struct {
	UserID         string
	TMDBID         int
	MediaType      string
	Title          string
	NextRelease    *time.Time
	Status         string
	PosterURL      string
	BackdropURL    string
	ListType       string
	UserRating     *int
	WatchCount     *int
	LastWatched    *time.Time
	RuntimeMinutes *int
	EpisodeCount   *int
	TMDBRating     *float64
	Genres         []string

	// carriedCount is what another list knows. It never replaces a count the
	// target list already has, unlike WatchCount.
	carriedCount int
}

// Postgres text[] does not round-trip through database/sql with the pgx stdlib
// driver, so genres cross the boundary as one joined string and are split and
// rebuilt inside the queries themselves. TMDB genre names never contain "|".
const genreSeparator = "|"

func joinGenres(values []string) string {
	cleaned := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" && !containsString(cleaned, value) {
			cleaned = append(cleaned, value)
		}
	}
	return strings.Join(cleaned, genreSeparator)
}

func splitGenres(value string) []string {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	parts := strings.Split(value, genreSeparator)
	genres := make([]string, 0, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part != "" {
			genres = append(genres, part)
		}
	}
	return genres
}

func (s *Store) ListByUser(ctx context.Context, userID string, listType string) ([]Title, error) {
	listType = normalizeListType(listType)
	query := `
		select id, user_id, tmdb_id, media_type, list_type, title, next_release, status,
		       poster_url, backdrop_url, user_rating, watch_count, last_watched_at,
		       runtime_minutes, episode_count, tmdb_rating, array_to_string(genres, '|'),
		       created_at, updated_at
		from saved_titles
		where user_id = $1`
	args := []any{userID}
	if listType != "" {
		query += " and list_type = $2"
		args = append(args, listType)
	}
	query += " order by updated_at desc"

	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]Title, 0)
	index := make(map[string]int)
	for rows.Next() {
		var item Title
		var nextRelease sql.NullTime
		var poster sql.NullString
		var backdrop sql.NullString
		var rowListType sql.NullString
		var userRating sql.NullInt32
		var lastWatched sql.NullTime
		var runtime sql.NullInt32
		var episodeCount sql.NullInt32
		var tmdbRating sql.NullFloat64
		var genres sql.NullString
		if err := rows.Scan(
			&item.ID,
			&item.UserID,
			&item.TMDBID,
			&item.MediaType,
			&rowListType,
			&item.Title,
			&nextRelease,
			&item.Status,
			&poster,
			&backdrop,
			&userRating,
			&item.WatchCount,
			&lastWatched,
			&runtime,
			&episodeCount,
			&tmdbRating,
			&genres,
			&item.CreatedAt,
			&item.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if nextRelease.Valid {
			item.NextRelease = &nextRelease.Time
		}
		if poster.Valid {
			item.PosterURL = poster.String
		}
		if backdrop.Valid {
			item.BackdropURL = backdrop.String
		}
		if userRating.Valid {
			rating := int(userRating.Int32)
			item.UserRating = &rating
		}
		if lastWatched.Valid {
			item.LastWatched = &lastWatched.Time
		}
		if runtime.Valid {
			value := int(runtime.Int32)
			item.RuntimeMinutes = &value
		}
		if episodeCount.Valid {
			value := int(episodeCount.Int32)
			item.EpisodeCount = &value
		}
		if tmdbRating.Valid {
			value := tmdbRating.Float64
			item.TMDBRating = &value
		}
		if genres.Valid {
			item.Genres = splitGenres(genres.String)
		}

		if rowListType.Valid {
			item.ListTypes = []string{rowListType.String}
		}
		key := fmt.Sprintf("%d:%s", item.TMDBID, item.MediaType)
		if idx, ok := index[key]; ok {
			existing := items[idx]
			changed := false
			if rowListType.Valid && !containsString(existing.ListTypes, rowListType.String) {
				existing.ListTypes = append(existing.ListTypes, rowListType.String)
				changed = true
			}
			// Genres are a per-title fact, but only the rows written after the
			// backfill carry them — take them from whichever row has them.
			if len(existing.Genres) == 0 && len(item.Genres) > 0 {
				existing.Genres = item.Genres
				changed = true
			}
			// Each list is its own row, and a newer one without a date must not
			// hide the date another row has. Rows come freshest first.
			if existing.NextRelease == nil && item.NextRelease != nil {
				existing.NextRelease = item.NextRelease
				if ReleaseAhead(*item.NextRelease, time.Now()) {
					existing.Status = "upcoming"
				}
				changed = true
			}
			if changed {
				items[idx] = existing
			}
			continue
		}
		items = append(items, item)
		index[key] = len(items) - 1
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// ListAllRows returns every saved row for a user without grouping by title.
// Unlike ListByUser, each list membership stays a separate Title so callers
// can reason about per-list signals such as rating, watch count and recency.
func (s *Store) ListAllRows(ctx context.Context, userID string) ([]Title, error) {
	rows, err := s.db.QueryContext(ctx, `
		select id, user_id, tmdb_id, media_type, list_type, title, next_release, status,
		       poster_url, backdrop_url, user_rating, watch_count, last_watched_at,
		       runtime_minutes, episode_count, tmdb_rating, array_to_string(genres, '|'),
		       created_at, updated_at
		from saved_titles
		where user_id = $1
		order by updated_at desc
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]Title, 0)
	for rows.Next() {
		var item Title
		var nextRelease sql.NullTime
		var poster sql.NullString
		var backdrop sql.NullString
		var rowListType sql.NullString
		var userRating sql.NullInt32
		var lastWatched sql.NullTime
		var runtime sql.NullInt32
		var episodeCount sql.NullInt32
		var tmdbRating sql.NullFloat64
		var genres sql.NullString
		if err := rows.Scan(
			&item.ID,
			&item.UserID,
			&item.TMDBID,
			&item.MediaType,
			&rowListType,
			&item.Title,
			&nextRelease,
			&item.Status,
			&poster,
			&backdrop,
			&userRating,
			&item.WatchCount,
			&lastWatched,
			&runtime,
			&episodeCount,
			&tmdbRating,
			&genres,
			&item.CreatedAt,
			&item.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if nextRelease.Valid {
			item.NextRelease = &nextRelease.Time
		}
		if poster.Valid {
			item.PosterURL = poster.String
		}
		if backdrop.Valid {
			item.BackdropURL = backdrop.String
		}
		if userRating.Valid {
			rating := int(userRating.Int32)
			item.UserRating = &rating
		}
		if lastWatched.Valid {
			item.LastWatched = &lastWatched.Time
		}
		if runtime.Valid {
			value := int(runtime.Int32)
			item.RuntimeMinutes = &value
		}
		if episodeCount.Valid {
			value := int(episodeCount.Int32)
			item.EpisodeCount = &value
		}
		if tmdbRating.Valid {
			value := tmdbRating.Float64
			item.TMDBRating = &value
		}
		if genres.Valid {
			item.Genres = splitGenres(genres.String)
		}
		if rowListType.Valid {
			item.ListTypes = []string{rowListType.String}
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func (s *Store) ListFollowSubscriptions(ctx context.Context) ([]FollowItem, error) {
	rows, err := s.db.QueryContext(ctx, `
		select user_id, tmdb_id, media_type, title, poster_url, backdrop_url
		from saved_titles
		where list_type = 'follow'
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]FollowItem, 0)
	for rows.Next() {
		var item FollowItem
		var poster sql.NullString
		var backdrop sql.NullString
		if err := rows.Scan(
			&item.UserID,
			&item.TMDBID,
			&item.MediaType,
			&item.Title,
			&poster,
			&backdrop,
		); err != nil {
			return nil, err
		}
		if poster.Valid {
			item.PosterURL = poster.String
		}
		if backdrop.Valid {
			item.BackdropURL = backdrop.String
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// querier is what a write needs: the database itself or a transaction on it.
type querier interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func (s *Store) Upsert(ctx context.Context, input UpsertInput) (Title, error) {
	if err := carryStats(ctx, s.db, &input); err != nil {
		return Title{}, err
	}
	return upsert(ctx, s.db, input)
}

// ReplaceStatus saves a verdict and removes the other ones of the title in one
// transaction, so that a failed save keeps the old verdict.
func (s *Store) ReplaceStatus(ctx context.Context, input UpsertInput) (Title, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Title{}, err
	}
	defer tx.Rollback()
	// Two replacements of one title would each miss the other's new row, so they
	// take turns until commit.
	if _, err := tx.ExecContext(ctx, `select pg_advisory_xact_lock(hashtextextended($1, 0))`,
		fmt.Sprintf("saved:%s:%d:%s", input.UserID, input.TMDBID, strings.TrimSpace(strings.ToLower(input.MediaType))),
	); err != nil {
		return Title{}, err
	}
	// Wait for a change of the rating or the count that is under way, so that it
	// is what gets carried over.
	if _, err := tx.ExecContext(ctx, `
		select 1 from saved_titles
		where user_id = $1 and tmdb_id = $2 and media_type = $3
		for update
	`, input.UserID, input.TMDBID, strings.TrimSpace(strings.ToLower(input.MediaType))); err != nil {
		return Title{}, err
	}
	if err := carryStats(ctx, tx, &input); err != nil {
		return Title{}, err
	}
	if err := removeStatusLists(ctx, tx, input.UserID, input.TMDBID, input.MediaType, input.ListType); err != nil {
		return Title{}, err
	}
	item, err := upsert(ctx, tx, input)
	if err != nil {
		return Title{}, err
	}
	if err := tx.Commit(); err != nil {
		return Title{}, err
	}
	return item, nil
}

func upsert(ctx context.Context, db querier, input UpsertInput) (Title, error) {
	mediaType := strings.TrimSpace(strings.ToLower(input.MediaType))
	if mediaType != "movie" && mediaType != "tv" {
		return Title{}, ErrInvalidMediaType
	}
	listType := normalizeListType(input.ListType)
	if listType == "" {
		listType = "follow"
	}
	status := strings.TrimSpace(input.Status)
	if status == "" {
		status = "upcoming"
	}

	var item Title
	var nextRelease sql.NullTime
	if input.NextRelease != nil {
		nextRelease = sql.NullTime{Time: *input.NextRelease, Valid: true}
	}

	var poster sql.NullString
	if input.PosterURL != "" {
		poster = sql.NullString{String: input.PosterURL, Valid: true}
	}
	var backdrop sql.NullString
	if input.BackdropURL != "" {
		backdrop = sql.NullString{String: input.BackdropURL, Valid: true}
	}
	var userRating sql.NullInt32
	if input.UserRating != nil {
		userRating = sql.NullInt32{Int32: int32(*input.UserRating), Valid: true}
	}
	var runtime sql.NullInt32
	if input.RuntimeMinutes != nil {
		runtime = sql.NullInt32{Int32: int32(*input.RuntimeMinutes), Valid: true}
	}
	var episodeCount sql.NullInt32
	if input.EpisodeCount != nil {
		episodeCount = sql.NullInt32{Int32: int32(*input.EpisodeCount), Valid: true}
	}
	var tmdbRating sql.NullFloat64
	if input.TMDBRating != nil {
		tmdbRating = sql.NullFloat64{Float64: *input.TMDBRating, Valid: true}
	}
	watchCountValue := input.carriedCount
	watchCountProvided := false
	if input.WatchCount != nil {
		watchCountValue = *input.WatchCount
		watchCountProvided = true
	}
	var lastWatched sql.NullTime
	if input.LastWatched != nil {
		lastWatched = sql.NullTime{Time: *input.LastWatched, Valid: true}
	}
	genresJoined := joinGenres(input.Genres)

	var rowListType sql.NullString
	var genresValue sql.NullString
	err := db.QueryRowContext(ctx, `
		insert into saved_titles (
			user_id, tmdb_id, media_type, list_type, title, next_release, status,
			poster_url, backdrop_url, user_rating, watch_count, last_watched_at,
			runtime_minutes, episode_count, tmdb_rating, genres
		)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
		        coalesce(string_to_array(nullif($17, ''), '|'), '{}'::text[]))
		on conflict (user_id, tmdb_id, media_type, list_type)
		do update set
			title = excluded.title,
			next_release = coalesce(excluded.next_release, saved_titles.next_release),
			status = excluded.status,
			poster_url = excluded.poster_url,
			backdrop_url = excluded.backdrop_url,
			user_rating = coalesce(excluded.user_rating, saved_titles.user_rating),
			watch_count = case when $16 or saved_titles.watch_count = 0 then excluded.watch_count else saved_titles.watch_count end,
			last_watched_at = coalesce(excluded.last_watched_at, saved_titles.last_watched_at),
			runtime_minutes = coalesce(excluded.runtime_minutes, saved_titles.runtime_minutes),
			episode_count = coalesce(excluded.episode_count, saved_titles.episode_count),
			tmdb_rating = coalesce(excluded.tmdb_rating, saved_titles.tmdb_rating),
			-- A save without metadata must not wipe genres a previous
			-- enrichment already stored.
			genres = case when $17 <> '' then excluded.genres else saved_titles.genres end,
			updated_at = now()
		returning id, user_id, tmdb_id, media_type, list_type, title, next_release, status,
		          poster_url, backdrop_url, user_rating, watch_count, last_watched_at,
		          runtime_minutes, episode_count, tmdb_rating, array_to_string(genres, '|'),
		          created_at, updated_at
	`,
		input.UserID,
		input.TMDBID,
		mediaType,
		listType,
		input.Title,
		nextRelease,
		status,
		poster,
		backdrop,
		userRating,
		watchCountValue,
		lastWatched,
		runtime,
		episodeCount,
		tmdbRating,
		watchCountProvided,
		genresJoined,
	).Scan(
		&item.ID,
		&item.UserID,
		&item.TMDBID,
		&item.MediaType,
		&rowListType,
		&item.Title,
		&nextRelease,
		&item.Status,
		&poster,
		&backdrop,
		&userRating,
		&item.WatchCount,
		&lastWatched,
		&runtime,
		&episodeCount,
		&tmdbRating,
		&genresValue,
		&item.CreatedAt,
		&item.UpdatedAt,
	)
	if err != nil {
		return Title{}, err
	}

	if nextRelease.Valid {
		item.NextRelease = &nextRelease.Time
	}
	if poster.Valid {
		item.PosterURL = poster.String
	}
	if backdrop.Valid {
		item.BackdropURL = backdrop.String
	}
	if userRating.Valid {
		rating := int(userRating.Int32)
		item.UserRating = &rating
	}
	if lastWatched.Valid {
		item.LastWatched = &lastWatched.Time
	}
	if genresValue.Valid {
		item.Genres = splitGenres(genresValue.String)
	}
	if runtime.Valid {
		value := int(runtime.Int32)
		item.RuntimeMinutes = &value
	}
	if episodeCount.Valid {
		value := int(episodeCount.Int32)
		item.EpisodeCount = &value
	}
	if tmdbRating.Valid {
		value := tmdbRating.Float64
		item.TMDBRating = &value
	}
	if rowListType.Valid {
		item.ListTypes = []string{rowListType.String}
	}

	return item, nil
}

func (s *Store) Delete(ctx context.Context, userID string, tmdbID int, mediaType string, listType string) error {
	mediaType = strings.TrimSpace(strings.ToLower(mediaType))
	if listType == "" {
		_, err := s.db.ExecContext(ctx, `
			delete from saved_titles where user_id = $1 and tmdb_id = $2 and media_type = $3
		`, userID, tmdbID, mediaType)
		return err
	}
	listType = normalizeListType(listType)
	if listType == "" {
		listType = "follow"
	}
	_, err := s.db.ExecContext(ctx, `
		delete from saved_titles where user_id = $1 and tmdb_id = $2 and media_type = $3 and list_type = $4
	`, userID, tmdbID, mediaType, listType)
	return err
}

func removeStatusLists(ctx context.Context, db querier, userID string, tmdbID int, mediaType string, keepType string) error {
	mediaType = strings.TrimSpace(strings.ToLower(mediaType))
	keepType = normalizeListType(keepType)
	if keepType == "" {
		return nil
	}
	_, err := db.ExecContext(ctx, `
		delete from saved_titles
		where user_id = $1 and tmdb_id = $2 and media_type = $3
		  and list_type in ('favorite', 'liked', 'watched', 'disliked')
		  and list_type <> $4
	`, userID, tmdbID, mediaType, keepType)
	return err
}

// carryStats fills the rating, the last watch and the watch count that input
// does not bring from the other lists of the title, so that a move between
// lists keeps them. It must run before the old rows are removed.
func carryStats(ctx context.Context, db querier, input *UpsertInput) error {
	if input.UserRating != nil && input.LastWatched != nil && input.WatchCount != nil {
		return nil
	}
	// The count of the verdict is the one the user edits, also when set to zero.
	var rating, watchCount sql.NullInt32
	var lastWatched sql.NullTime
	err := db.QueryRowContext(ctx, `
		select user_rating, last_watched_at, (
			select watch_count from saved_titles
			where user_id = $1 and tmdb_id = $2 and media_type = $3
			order by list_type in ('favorite', 'liked', 'watched', 'disliked') desc,
			         watch_count > 0 desc, updated_at desc
			limit 1
		)
		from saved_titles
		where user_id = $1 and tmdb_id = $2 and media_type = $3
		order by (user_rating is not null) desc, updated_at desc
		limit 1
	`, input.UserID, input.TMDBID, strings.TrimSpace(strings.ToLower(input.MediaType))).Scan(&rating, &lastWatched, &watchCount)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if input.UserRating == nil && rating.Valid {
		value := int(rating.Int32)
		input.UserRating = &value
	}
	if input.LastWatched == nil && lastWatched.Valid {
		input.LastWatched = &lastWatched.Time
	}
	input.carriedCount = int(watchCount.Int32)
	return nil
}

func (s *Store) UpdateStats(
	ctx context.Context,
	userID string,
	tmdbID int,
	mediaType string,
	listType string,
	userRating *int,
	watchCount *int,
	lastWatched *time.Time,
) error {
	mediaType = strings.TrimSpace(strings.ToLower(mediaType))
	listType = normalizeListType(listType)
	if listType == "" {
		listType = "follow"
	}
	var rating sql.NullInt32
	if userRating != nil {
		rating = sql.NullInt32{Int32: int32(*userRating), Valid: true}
	}
	var count sql.NullInt32
	if watchCount != nil {
		count = sql.NullInt32{Int32: int32(*watchCount), Valid: true}
	}
	var watched sql.NullTime
	if lastWatched != nil {
		watched = sql.NullTime{Time: *lastWatched, Valid: true}
	}
	_, err := s.db.ExecContext(ctx, `
		update saved_titles
		set user_rating = coalesce($5, user_rating),
		    watch_count = coalesce($6, watch_count),
		    last_watched_at = coalesce($7, last_watched_at),
		    updated_at = now()
		where user_id = $1 and tmdb_id = $2 and media_type = $3 and list_type = $4
	`, userID, tmdbID, mediaType, listType, rating, count, watched)
	return err
}

func normalizeListType(value string) string {
	listType := strings.TrimSpace(strings.ToLower(value))
	switch listType {
	case "follow", "watchlist", "favorite", "liked", "watched", "disliked":
		return listType
	default:
		return ""
	}
}

func containsString(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
