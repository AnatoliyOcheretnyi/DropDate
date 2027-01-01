package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/games"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// stubFrameSuggester backs a real release.Service with a details source that
// fails with err, or answers with empty, unusable details.
type stubFrameSuggester struct {
	stubDiscoverSuggester
	err   error
	calls []int
}

func (s *stubFrameSuggester) Details(_ context.Context, id int, _ string) (release.Details, error) {
	s.calls = append(s.calls, id)
	return release.Details{}, s.err
}

func (s *stubFrameSuggester) Recommendations(context.Context, int, string, int) ([]release.Suggestion, error) {
	return nil, nil
}

func serveFrame(t *testing.T, suggester *stubFrameSuggester, target string) *httptest.ResponseRecorder {
	t.Helper()
	logger := log.New(io.Discard, "", 0)
	releases := release.NewService(nil, suggester, logger)
	server := NewServer(releases, nil, nil, nil, nil, games.NewService(releases, logger), nil, nil, logger, ServerOptions{})
	rec := httptest.NewRecorder()
	server.Routes().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}

func TestGamesFrameIgnoresSeedCountAndDaily(t *testing.T) {
	var requested [][]int
	for _, target := range []string{
		"/games/questions?mode=frame",
		"/games/questions?mode=frame&count=20&daily=1&seed=12345",
		"/games/questions?mode=frame&seed=999",
	} {
		// Unusable details: the response is empty, the calls show which films were tried.
		suggester := &stubFrameSuggester{}
		before := time.Now().UTC().Format(time.DateOnly)
		rec := serveFrame(t, suggester, target)
		after := time.Now().UTC().Format(time.DateOnly)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", target, rec.Code, rec.Body.String())
		}
		var body games.Questions
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Items == nil || body.Meta.Mode != games.ModeFrame || (body.Meta.Day != before && body.Meta.Day != after) {
			t.Fatalf("%s: %s", target, rec.Body.String())
		}
		requested = append(requested, suggester.calls)
	}
	// (A run across UTC midnight would legitimately try other films.)
	for _, calls := range requested[1:] {
		if len(calls) == 0 || calls[0] != requested[0][0] {
			t.Fatalf("parameters changed the film: %v", requested)
		}
	}
}

func TestGamesFrameDetailsFailure(t *testing.T) {
	suggester := &stubFrameSuggester{err: errors.New("tmdb down: secret cause")}
	rec := serveFrame(t, suggester, "/games/questions?mode=frame&count=1&daily=1")

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d", rec.Code)
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["error"] != "failed to generate questions" {
		t.Fatalf("body = %s", rec.Body.String())
	}
	if len(suggester.calls) != 1 {
		t.Fatalf("calls = %v", suggester.calls)
	}
}
