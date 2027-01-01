package httpapi

import (
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

type upcomingStub struct {
	savedTitleLocalizer
	broken map[string]bool
}

func (s upcomingStub) Upcoming(_ context.Context, mediaType string, _ int) ([]release.Suggestion, error) {
	if s.broken[mediaType] {
		return nil, errors.New("upstream is down")
	}
	return []release.Suggestion{{ID: 1, Title: "T", MediaType: mediaType}}, nil
}

func TestUpcomingHandlerKeepsTheHealthyHalf(t *testing.T) {
	for _, tc := range []struct {
		broken map[string]bool
		status int
		body   []string
	}{
		{nil, http.StatusOK, []string{`"movies":[{"id":1`, `"series":[{"id":1`}},
		{map[string]bool{"tv": true}, http.StatusOK, []string{`"movies":[{"id":1`, `"series":[]`, `"unavailableSections":["series"]`}},
		{map[string]bool{"movie": true}, http.StatusOK, []string{`"movies":[]`, `"series":[{"id":1`, `"unavailableSections":["movies"]`}},
		{map[string]bool{"movie": true, "tv": true}, http.StatusInternalServerError, []string{"failed to fetch upcoming titles"}},
	} {
		logger := log.New(io.Discard, "", 0)
		server := &Server{releases: release.NewService(nil, upcomingStub{broken: tc.broken}, logger), logger: logger}
		rec := httptest.NewRecorder()
		server.upcomingHandler(rec, httptest.NewRequest(http.MethodGet, "/upcoming?limit=2000000", nil))
		if rec.Code != tc.status {
			t.Fatalf("broken=%v status=%d", tc.broken, rec.Code)
		}
		for _, want := range tc.body {
			if !strings.Contains(rec.Body.String(), want) {
				t.Fatalf("broken=%v body=%s", tc.broken, rec.Body.String())
			}
		}
	}
}

// slowDetailsStub dates the first title at once and never answers for the second.
type slowDetailsStub struct{ upcomingStub }

func (slowDetailsStub) Upcoming(_ context.Context, mediaType string, _ int) ([]release.Suggestion, error) {
	return []release.Suggestion{{ID: 1, MediaType: mediaType}, {ID: 2, MediaType: mediaType}}, nil
}

func (slowDetailsStub) Details(ctx context.Context, id int, _ string) (release.Details, error) {
	if id == 2 {
		<-ctx.Done()
		return release.Details{}, ctx.Err()
	}
	return release.Details{ID: id}, nil
}

func (slowDetailsStub) Recommendations(context.Context, int, string, int) ([]release.Suggestion, error) {
	return nil, nil
}

func TestUpcomingHandlerMarksACutShortList(t *testing.T) {
	logger := log.New(io.Discard, "", 0)
	server := &Server{releases: release.NewService(nil, slowDetailsStub{}, logger), logger: logger}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	rec := httptest.NewRecorder()
	server.upcomingHandler(rec, httptest.NewRequestWithContext(ctx, http.MethodGet, "/upcoming", nil))
	body := rec.Body.String()
	if rec.Code != http.StatusOK || !strings.Contains(body, `"incompleteSections":["movies","series"]`) ||
		!strings.Contains(body, `"movies":[{"id":1`) || strings.Contains(body, "unavailableSections") {
		t.Fatalf("status=%d body=%s", rec.Code, body)
	}
}
