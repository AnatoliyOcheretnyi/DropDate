package httpapi

import (
	"encoding/json"
	"math"
	"net/http"
	"strconv"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/episodes"
)

func (s *Server) episodesHandler(w http.ResponseWriter, r *http.Request) {
	uid, e := s.requireUserID(r)
	if e != nil {
		writeError(w, 401, "unauthorized")
		return
	}
	if s.episodes == nil {
		writeError(w, 503, "episodes unavailable")
		return
	}
	if r.Method == http.MethodGet {
		id, _ := strconv.Atoi(r.URL.Query().Get("tmdbId"))
		items, e := s.episodes.List(r.Context(), uid, id)
		if e != nil {
			writeError(w, 500, "progress failed")
			return
		}
		writeJSON(w, 200, map[string]any{"items": items})
		return
	}
	if r.Method == http.MethodPost {
		var in struct {
			TMDBID, SeasonNumber, EpisodeNumber, EpisodeCount int
			Watched                                           bool
			Rating                                            *int
		}
		if json.NewDecoder(r.Body).Decode(&in) != nil || in.TMDBID <= 0 || in.SeasonNumber < 0 {
			writeError(w, 400, "invalid progress")
			return
		}
		// The season form is the only one that needs no episode number.
		if (in.Rating != nil || in.EpisodeCount <= 0) && in.EpisodeNumber < 1 {
			writeError(w, 400, "invalid progress")
			return
		}
		if in.Rating != nil {
			e = s.episodes.Rate(r.Context(), uid, in.TMDBID, in.SeasonNumber, in.EpisodeNumber, in.Rating)
		} else if in.EpisodeCount > 0 {
			e = s.episodes.SetSeason(r.Context(), uid, in.TMDBID, in.SeasonNumber, in.EpisodeCount, in.Watched)
		} else {
			e = s.episodes.Set(r.Context(), uid, in.TMDBID, in.SeasonNumber, in.EpisodeNumber, in.Watched)
		}
		if e != nil {
			writeError(w, 500, "update failed")
			return
		}
		writeJSON(w, 200, map[string]string{"status": "updated"})
		return
	}
	methodNotAllowed(w)
}
func (s *Server) episodesContinueHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w)
		return
	}
	uid, e := s.requireUserID(r)
	if e != nil {
		writeError(w, 401, "unauthorized")
		return
	}
	if s.episodes == nil {
		writeError(w, 503, "episodes unavailable")
		return
	}
	items, e := s.episodes.Continue(r.Context(), uid, wantsFinished(r))
	if e != nil {
		s.logger.Printf("continue watching failed: %v", e)
		writeError(w, 500, "continue failed")
		return
	}
	writeJSON(w, 200, map[string]any{"items": items})
}

// wantsFinished is the opt-in of clients that can show finished series. Released
// clients send no parameter and must get the answer they always got.
func wantsFinished(r *http.Request) bool { return r.URL.Query().Get("finished") == "1" }

func (s *Server) episodesMetadataHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w)
		return
	}
	if _, err := s.requireUserID(r); err != nil {
		writeError(w, 401, "unauthorized")
		return
	}
	tmdbID, _ := strconv.Atoi(r.URL.Query().Get("tmdbId"))
	season, _ := strconv.Atoi(r.URL.Query().Get("season"))
	if tmdbID <= 0 || season < 0 {
		writeError(w, 400, "invalid season")
		return
	}
	items, err := s.releases.SeasonEpisodes(r.Context(), tmdbID, season)
	if err != nil {
		s.logger.Printf("season metadata failed: %v", err)
		writeError(w, 502, "metadata failed")
		return
	}
	writeJSON(w, 200, map[string]any{"items": items})
}

// episodesTrackingHandler reads or changes the status and position of one series.
func (s *Server) episodesTrackingHandler(w http.ResponseWriter, r *http.Request) {
	uid, err := s.requireUserID(r)
	if err != nil {
		writeError(w, 401, "unauthorized")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		methodNotAllowed(w)
		return
	}
	if s.episodes == nil {
		writeError(w, 503, "episodes unavailable")
		return
	}
	var in struct {
		TMDBID        int   `json:"tmdbId"`
		InProgress    *bool `json:"inProgress"`
		SeasonNumber  *int  `json:"seasonNumber"`
		EpisodeNumber *int  `json:"episodeNumber"`
	}
	validID := func() bool { return in.TMDBID > 0 && in.TMDBID <= math.MaxInt32 }
	var result episodes.Tracking
	if r.Method == http.MethodGet {
		in.TMDBID, _ = strconv.Atoi(r.URL.Query().Get("tmdbId"))
		if !validID() {
			writeError(w, 400, "invalid tracking")
			return
		}
		result, err = s.episodes.Tracking(r.Context(), uid, in.TMDBID)
	} else {
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in) != nil || !validID() {
			writeError(w, 400, "invalid tracking")
			return
		}
		season, episode := in.SeasonNumber, in.EpisodeNumber
		switch {
		case in.InProgress != nil && season == nil && episode == nil:
			result, err = s.episodes.SetInProgress(r.Context(), uid, in.TMDBID, *in.InProgress)
		case in.InProgress == nil && season != nil && episode != nil &&
			*season >= 0 && *season <= math.MaxInt32 && *episode >= 1 && *episode <= math.MaxInt32:
			result, err = s.episodes.SetPosition(r.Context(), uid, in.TMDBID, *season, *episode)
		default:
			writeError(w, 400, "invalid tracking")
			return
		}
	}
	if err != nil {
		s.logger.Printf("series tracking failed: %v", err)
		writeError(w, 500, "tracking failed")
		return
	}
	writeJSON(w, 200, map[string]any{"tracking": result})
}
