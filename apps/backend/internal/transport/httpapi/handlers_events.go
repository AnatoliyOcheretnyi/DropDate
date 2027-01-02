package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
)

var eventNames = []string{
	"page_view", "title_saved", "title_watched", "recommendations_shown",
	"recommendation_opened", "recommendation_feedback", "world_country_selected",
	"taste_onboarding_started", "taste_onboarding_completed", "daily_pick_revealed",
	"daily_pick_saved", "daily_pick_disliked", "save_login_prompted", "save_replayed",
	"taste_picks_started", "taste_picks_shown", "premiere_reminder_set",
	"daily_frame_started", "daily_frame_finished", "mood_started",
	"signup_opened", "signup_submitted", "signup_completed", "offline_opened",
}

var eventValues = map[string][]string{
	"surface":   {"home", "world", "guest_home", "calendar", "games", "mood", "title", "saved"},
	"mediaType": {"movie", "tv"},
	"listType":  {"follow", "watchlist", "favorite", "liked", "watched", "disliked"},
	"route": {
		"/", "/search", "/saved", "/calendar", "/mood", "/vibe", "/bridge", "/world",
		"/changelog", "/profile", "/friends", "/friends/activity", "/friends/[id]",
		"/friends/lists/[listId]", "/games", "/games/[game]", "/title/[mediaType]/[id]",
		"/person/[id]", "/shared/[token]", "/auth/verify", "/auth/reset", "/other",
		"/offline", "/privacy", "/terms", "/support",
	},
}

func validEventProperty(key string, raw json.RawMessage) (string, bool) {
	if key == "count" {
		n, err := strconv.Atoi(string(raw))
		return strconv.Itoa(n), err == nil && n >= 1 && n <= 50
	}
	var value string
	if json.Unmarshal(raw, &value) != nil {
		return "", false
	}
	return value, slices.Contains(eventValues[key], value)
}

func (s *Server) eventsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		methodNotAllowed(w)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "request body too large")
		return
	}
	var fields map[string]json.RawMessage
	var properties map[string]json.RawMessage
	var event string
	if err != nil || json.Unmarshal(body, &fields) != nil || fields == nil {
		writeErrorWithDetails(w, 400, "invalid_json", "invalid event payload", nil)
		return
	}
	for key, raw := range fields {
		switch key {
		case "event":
			if bytes.Equal(raw, []byte("null")) || json.Unmarshal(raw, &event) != nil {
				writeErrorWithDetails(w, 400, "invalid_json", "invalid event payload", nil)
				return
			}
		case "properties":
			if json.Unmarshal(raw, &properties) != nil {
				writeErrorWithDetails(w, 400, "invalid_json", "invalid event payload", nil)
				return
			}
		default:
			writeErrorWithDetails(w, 400, "invalid_json", "invalid event payload", nil)
			return
		}
	}
	if !slices.Contains(eventNames, event) {
		writeErrorWithDetails(w, 400, "unknown_event", "unknown event", nil)
		return
	}
	pairs := make([]string, 0, len(properties))
	for key, raw := range properties {
		value, ok := validEventProperty(key, raw)
		if !ok {
			writeErrorWithDetails(w, 400, "invalid_property", "invalid property", nil)
			return
		}
		pairs = append(pairs, key+"="+value)
	}
	slices.Sort(pairs)
	s.logger.Println(strings.Join(append([]string{"event=" + event}, pairs...), " "))
	w.WriteHeader(http.StatusNoContent)
}
