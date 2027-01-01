package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/achievements"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/auth"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/saved"
)

type savedItem struct {
	Translation    *release.TranslationInfo `json:"translation,omitempty"`
	TMDBID         int                      `json:"tmdbId"`
	MediaType      string                   `json:"mediaType"`
	Title          string                   `json:"title"`
	NextRelease    string                   `json:"nextRelease,omitempty"`
	Status         string                   `json:"status"`
	PosterURL      string                   `json:"posterUrl,omitempty"`
	BackdropURL    string                   `json:"backdropUrl,omitempty"`
	ListTypes      []string                 `json:"listTypes,omitempty"`
	UserRating     *int                     `json:"userRating,omitempty"`
	WatchCount     int                      `json:"watchCount,omitempty"`
	LastWatchedAt  string                   `json:"lastWatchedAt,omitempty"`
	RuntimeMinutes *int                     `json:"runtimeMinutes,omitempty"`
	EpisodeCount   *int                     `json:"episodeCount,omitempty"`
	TMDBRating     *float64                 `json:"tmdbRating,omitempty"`
	Genres         []string                 `json:"genres,omitempty"`
	CreatedAt      string                   `json:"createdAt,omitempty"`
	Source         string                   `json:"source"`
	Type           string                   `json:"type"`
}

type saveRequest struct {
	TMDBID        int    `json:"tmdbId"`
	MediaType     string `json:"mediaType"`
	Title         string `json:"title"`
	NextRelease   string `json:"nextRelease"`
	Status        string `json:"status"`
	PosterURL     string `json:"posterUrl"`
	BackdropURL   string `json:"backdropUrl"`
	ListType      string `json:"listType"`
	UserRating    *int   `json:"userRating,omitempty"`
	WatchCount    *int   `json:"watchCount,omitempty"`
	LastWatchedAt string `json:"lastWatchedAt,omitempty"`
}

type updateStatsRequest struct {
	TMDBID        int    `json:"tmdbId"`
	MediaType     string `json:"mediaType"`
	ListType      string `json:"listType"`
	UserRating    *int   `json:"userRating,omitempty"`
	WatchCount    *int   `json:"watchCount,omitempty"`
	LastWatchedAt string `json:"lastWatchedAt,omitempty"`
}

func (s *Server) savedHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		s.handleSavedList(w, r)
	case http.MethodPost:
		s.handleSavedUpsert(w, r)
	default:
		methodNotAllowed(w)
	}
}

func (s *Server) savedItemHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodDelete:
		s.handleSavedDelete(w, r)
	case http.MethodPatch:
		s.handleSavedUpdate(w, r)
	default:
		methodNotAllowed(w)
	}
}

func (s *Server) handleSavedDelete(w http.ResponseWriter, r *http.Request) {
	userID, err := s.requireUserID(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if s.saved == nil {
		writeError(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}

	tmdbIDStr := strings.TrimSpace(r.URL.Query().Get("tmdbId"))
	mediaType := strings.TrimSpace(r.URL.Query().Get("mediaType"))
	listType := strings.TrimSpace(r.URL.Query().Get("listType"))
	if tmdbIDStr == "" || mediaType == "" {
		writeError(w, http.StatusBadRequest, "tmdbId and mediaType are required")
		return
	}
	if listType != "" {
		if normalized, ok := normalizeListType(listType); ok {
			listType = normalized
		} else {
			writeError(w, http.StatusBadRequest, "invalid listType")
			return
		}
	}
	tmdbID, err := strconv.Atoi(tmdbIDStr)
	if err != nil || tmdbID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid tmdbId")
		return
	}

	if err := s.saved.Remove(r.Context(), userID, tmdbID, mediaType, listType); err != nil {
		s.logger.Printf("saved delete failed: %v", err)
		writeError(w, http.StatusInternalServerError, "failed to delete saved title")
		return
	}

	s.invalidateRecommendations(userID)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleSavedUpdate(w http.ResponseWriter, r *http.Request) {
	userID, err := s.requireUserID(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if s.saved == nil {
		writeError(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}

	var payload updateStatsRequest
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if payload.TMDBID <= 0 || payload.MediaType == "" || payload.ListType == "" {
		writeError(w, http.StatusBadRequest, "tmdbId, mediaType and listType are required")
		return
	}
	if normalized, ok := normalizeListType(payload.ListType); ok {
		payload.ListType = normalized
	} else {
		writeError(w, http.StatusBadRequest, "invalid listType")
		return
	}
	var lastWatched *time.Time
	if strings.TrimSpace(payload.LastWatchedAt) != "" {
		if parsed, err := time.Parse(time.RFC3339, payload.LastWatchedAt); err == nil {
			lastWatched = &parsed
		}
	}

	if err := s.saved.UpdateStats(
		r.Context(),
		userID,
		payload.TMDBID,
		payload.MediaType,
		payload.ListType,
		payload.UserRating,
		payload.WatchCount,
		lastWatched,
	); err != nil {
		s.logger.Printf("saved stats update failed: %v", err)
		writeError(w, http.StatusInternalServerError, "failed to update saved stats")
		return
	}

	s.invalidateRecommendations(userID)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleSavedList(w http.ResponseWriter, r *http.Request) {
	userID, err := s.requireUserID(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if s.saved == nil {
		writeError(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}

	listType := strings.TrimSpace(r.URL.Query().Get("listType"))
	if listType != "" {
		if normalized, ok := normalizeListType(listType); ok {
			listType = normalized
		} else {
			writeError(w, http.StatusBadRequest, "invalid listType")
			return
		}
	}
	items, err := s.saved.List(r.Context(), userID, listType)
	if err != nil {
		s.logger.Printf("saved list failed: %v", err)
		writeError(w, http.StatusInternalServerError, "failed to fetch saved titles")
		return
	}

	payload := make([]savedItem, 0, len(items))
	for _, item := range items {
		payload = append(payload, mapSavedItem(item))
	}
	s.localizeSavedItems(r.Context(), payload)

	writeJSON(w, http.StatusOK, map[string]any{"items": payload})
}

func (s *Server) localizeSavedItems(ctx context.Context, items []savedItem) {
	if s.releases == nil {
		return
	}
	titles := make([]release.Suggestion, len(items))
	for i, item := range items {
		titles[i] = release.Suggestion{ID: item.TMDBID, MediaType: item.MediaType, Title: item.Title}
	}
	localized := s.releases.LocalizeTitles(ctx, titles)
	for i := range items {
		items[i].Title = localized[i].Title
		items[i].Translation = localized[i].Translation
	}
}

func (s *Server) handleSavedUpsert(w http.ResponseWriter, r *http.Request) {
	userID, err := s.requireUserID(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if s.saved == nil {
		writeError(w, http.StatusServiceUnavailable, "storage unavailable")
		return
	}

	var payload saveRequest
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if payload.TMDBID <= 0 || payload.MediaType == "" || strings.TrimSpace(payload.Title) == "" {
		writeError(w, http.StatusBadRequest, "tmdbId, mediaType and title are required")
		return
	}
	if payload.ListType != "" {
		if normalized, ok := normalizeListType(payload.ListType); ok {
			payload.ListType = normalized
		} else {
			writeError(w, http.StatusBadRequest, "invalid listType")
			return
		}
	}

	nextRelease := parseReleaseDate(payload.NextRelease)
	var lastWatched *time.Time
	if strings.TrimSpace(payload.LastWatchedAt) != "" {
		if parsed, err := time.Parse(time.RFC3339, payload.LastWatchedAt); err == nil {
			lastWatched = &parsed
		}
	}
	input := saved.UpsertInput{
		UserID:      userID,
		TMDBID:      payload.TMDBID,
		MediaType:   payload.MediaType,
		Title:       strings.TrimSpace(payload.Title),
		NextRelease: nextRelease,
		Status:      payload.Status,
		PosterURL:   strings.TrimSpace(payload.PosterURL),
		BackdropURL: strings.TrimSpace(payload.BackdropURL),
		ListType:    strings.TrimSpace(payload.ListType),
		UserRating:  payload.UserRating,
		WatchCount:  payload.WatchCount,
		LastWatched: lastWatched,
	}

	// A saved-list click is a durable user action. Persist it before any
	// optional metadata lookup and let the short database write finish even if
	// the browser navigates away or reloads immediately after the click.
	writeContext, cancelWrite := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
	defer cancelWrite()
	item, err := s.saved.Upsert(writeContext, input)
	if err != nil {
		if errors.Is(err, saved.ErrInvalidMediaType) {
			writeError(w, http.StatusBadRequest, "invalid mediaType")
			return
		}
		s.logger.Printf("saved upsert failed: %v", err)
		writeError(w, http.StatusInternalServerError, "failed to save title")
		return
	}

	// Metadata improves statistics but must never gate the saved-list write.
	// Enrich the already-persisted row only when the external lookup succeeds.
	if s.releases != nil {
		// TMDB gets its own budget, and the second write a fresh one: a slow
		// answer must not leave the write an expired context.
		detailsContext, cancelDetails := context.WithTimeout(r.Context(), 4*time.Second)
		defer cancelDetails()
		if details, detailsErr := s.releases.Details(detailsContext, payload.TMDBID, payload.MediaType); detailsErr == nil {
			if input.NextRelease == nil {
				details = s.releases.InCinemas(detailsContext, details)
			}
			input = applySavedDetails(input, details, input.NextRelease != nil, time.Now())
			enrichContext, cancelEnrich := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
			defer cancelEnrich()
			if enriched, enrichErr := s.saved.Upsert(enrichContext, input); enrichErr != nil {
				s.logger.Printf("saved metadata enrichment failed: %v", enrichErr)
			} else {
				item = enriched
			}
		}
	}

	s.invalidateRecommendations(userID)

	var unlocked []achievements.UnlockedEvent
	if s.achievements != nil && len(item.ListTypes) > 0 {
		events, err := s.achievements.RecordProgress(r.Context(), userID, item.ListTypes[0])
		if err != nil {
			s.logger.Printf("achievements record failed: %v", err)
		} else {
			unlocked = events
		}
	}

	writeJSON(w, http.StatusOK, saveResponse{
		savedItem:            mapSavedItem(item),
		UnlockedAchievements: unlocked,
	})
}

// parseReleaseDate accepts RFC3339 or YYYY-MM-DD. Anything else, and years
// before 1900, count as no date at all.
func parseReleaseDate(value string) *time.Time {
	value = strings.TrimSpace(value)
	for _, layout := range []string{time.RFC3339, time.DateOnly} {
		if parsed, err := time.Parse(layout, value); err == nil && parsed.Year() >= 1900 {
			return &parsed
		}
	}
	return nil
}

// applySavedDetails adds TMDB metadata to a save. The client's date wins;
// without one a movie takes its release date and a series its next episode.
// A series never takes a first or last air date: that would show an old episode
// as a release.
func applySavedDetails(input saved.UpsertInput, details release.Details, clientHasDate bool, now time.Time) saved.UpsertInput {
	if details.Runtime > 0 {
		value := details.Runtime
		input.RuntimeMinutes = &value
	}
	if details.EpisodeCount > 0 {
		value := details.EpisodeCount
		input.EpisodeCount = &value
	}
	if details.VoteAverage > 0 {
		value := details.VoteAverage
		input.TMDBRating = &value
	}
	// Genres come from the same lookup the saved list already makes, so the
	// client-side genre filter costs no extra TMDB request.
	if len(details.Genres) > 0 {
		input.Genres = details.Genres
	}
	if clientHasDate {
		return input
	}
	var date string
	switch strings.ToLower(strings.TrimSpace(input.MediaType)) {
	case "movie":
		date = details.ReleaseDate
	case "tv":
		date = details.NextAirDate
	}
	if parsed := parseReleaseDate(date); parsed != nil {
		input.NextRelease = parsed
		if saved.ReleaseAhead(*parsed, now) {
			input.Status = "upcoming"
		}
	}
	return input
}

type saveResponse struct {
	savedItem
	UnlockedAchievements []achievements.UnlockedEvent `json:"unlockedAchievements,omitempty"`
}

// invalidateRecommendations schedules a debounced refresh of the user's cached
// recommendation feeds after a saved-list change.
func (s *Server) invalidateRecommendations(userID string) {
	if s.recommendations == nil {
		return
	}
	s.recommendations.MarkDirty(userID)
}

func (s *Server) requireUserID(r *http.Request) (string, error) {
	if s.auth == nil {
		return "", auth.ErrInvalidToken
	}
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	if authHeader == "" {
		return "", auth.ErrInvalidToken
	}
	parts := strings.SplitN(authHeader, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "bearer") {
		return "", auth.ErrInvalidToken
	}
	userID, err := s.auth.ParseAccessToken(strings.TrimSpace(parts[1]))
	if err != nil {
		return "", err
	}
	// A signed JWT must stop authorizing requests after account deletion.
	if _, err := s.auth.GetByID(r.Context(), userID); err != nil {
		return "", err
	}
	return userID, nil
}

func mapSavedItem(item saved.Title) savedItem {
	nextRelease := ""
	if item.NextRelease != nil {
		nextRelease = item.NextRelease.Format(time.RFC3339)
	}
	lastWatched := ""
	if item.LastWatched != nil {
		lastWatched = item.LastWatched.Format(time.RFC3339)
	}
	mediaType := item.MediaType
	releaseType := "series"
	if mediaType == "movie" {
		releaseType = "movie"
	}
	createdAt := ""
	if !item.CreatedAt.IsZero() {
		createdAt = item.CreatedAt.Format(time.RFC3339)
	}
	return savedItem{
		TMDBID:         item.TMDBID,
		MediaType:      mediaType,
		Title:          item.Title,
		NextRelease:    nextRelease,
		Status:         item.Status,
		PosterURL:      item.PosterURL,
		BackdropURL:    item.BackdropURL,
		ListTypes:      item.ListTypes,
		UserRating:     item.UserRating,
		WatchCount:     item.WatchCount,
		LastWatchedAt:  lastWatched,
		RuntimeMinutes: item.RuntimeMinutes,
		EpisodeCount:   item.EpisodeCount,
		TMDBRating:     item.TMDBRating,
		Genres:         item.Genres,
		CreatedAt:      createdAt,
		Source:         "tmdb",
		Type:           releaseType,
	}
}

func normalizeListType(value string) (string, bool) {
	listType := strings.TrimSpace(strings.ToLower(value))
	switch listType {
	case "follow", "watchlist", "favorite", "liked", "watched", "disliked":
		return listType, true
	default:
		return "", false
	}
}
