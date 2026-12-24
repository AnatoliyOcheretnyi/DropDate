package httpapi

import (
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/episodes"
)

// The service has no database: every case must be answered before any query.
func TestEpisodeRequestsAreRejectedBeforeAnyWrite(t *testing.T) {
	s := &Server{auth: &deletionAuth{}, episodes: episodes.NewService(nil, nil), logger: log.New(io.Discard, "", 0)}
	for _, tc := range []struct {
		handler        http.HandlerFunc
		method, target string
		token, body    string
		status         int
	}{
		{s.episodesTrackingHandler, "GET", "/episodes/tracking?tmdbId=1", "", "", 401},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "bad", `{"tmdbId":1,"inProgress":true}`, 401},
		{s.episodesContinueHandler, "GET", "/episodes/continue", "", "", 401},
		{s.episodesTrackingHandler, "DELETE", "/episodes/tracking", "valid", "", 405},
		{s.episodesTrackingHandler, "GET", "/episodes/tracking?tmdbId=0", "valid", "", 400},
		{s.episodesTrackingHandler, "GET", "/episodes/tracking?tmdbId=2147483648", "valid", "", 400},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "valid", `{`, 400},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "valid", `{"tmdbId":-1,"inProgress":true}`, 400},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "valid", `{"tmdbId":1}`, 400},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "valid", `{"tmdbId":1,"inProgress":true,"seasonNumber":1,"episodeNumber":1}`, 400},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "valid", `{"tmdbId":1,"seasonNumber":1}`, 400},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "valid", `{"tmdbId":1,"seasonNumber":-1,"episodeNumber":1}`, 400},
		{s.episodesTrackingHandler, "POST", "/episodes/tracking", "valid", `{"tmdbId":1,"seasonNumber":1,"episodeNumber":0}`, 400},
		{s.episodesHandler, "POST", "/episodes", "valid", `{"tmdbId":1,"seasonNumber":1,"episodeNumber":0,"watched":true}`, 400},
		{s.episodesHandler, "POST", "/episodes", "valid", `{"tmdbId":1,"seasonNumber":1,"rating":5}`, 400},
		{s.episodesHandler, "POST", "/episodes", "valid", `{"tmdbId":0,"seasonNumber":1,"episodeNumber":1}`, 400},
	} {
		r := httptest.NewRequest(tc.method, tc.target, strings.NewReader(tc.body))
		if tc.token != "" {
			r.Header.Set("Authorization", "Bearer "+tc.token)
		}
		w := httptest.NewRecorder()
		tc.handler(w, r)
		if w.Code != tc.status {
			t.Errorf("%s %s %s: status %d, want %d", tc.method, tc.target, tc.body, w.Code, tc.status)
		}
	}
}

func TestFinishedSeriesAreOptIn(t *testing.T) {
	for target, want := range map[string]bool{
		"/episodes/continue":               false,
		"/episodes/continue?finished=1":    true,
		"/episodes/continue?finished=0":    false,
		"/episodes/continue?finished=true": false,
		"/episodes/continue?finished=":     false,
	} {
		if got := wantsFinished(httptest.NewRequest("GET", target, nil)); got != want {
			t.Errorf("%s: %v", target, got)
		}
	}
}
