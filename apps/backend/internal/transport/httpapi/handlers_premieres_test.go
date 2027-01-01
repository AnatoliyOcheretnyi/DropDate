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

// premieresStub lists one new series in every asked week, or fails.
type premieresStub struct {
	savedTitleLocalizer
	down bool
}

func (s premieresStub) Discover(_ context.Context, p release.DiscoverParams) ([]release.DiscoverItem, error) {
	if s.down {
		return nil, errors.New("upstream is down")
	}
	if p.MediaType != "tv" || p.ReleaseDateGTE == "" || p.Page != 1 {
		return nil, nil
	}
	return []release.DiscoverItem{{TMDBID: 1, Title: "T", Popularity: 12, PosterURL: "p", ReleaseDate: p.ReleaseDateGTE}}, nil
}

func premieresRouter(stub premieresStub, limit int) http.Handler {
	logger := log.New(io.Discard, "", 0)
	return NewServer(release.NewService(nil, stub, logger), nil, nil, nil, nil, nil, nil, nil, logger,
		ServerOptions{RateLimits: RateLimitConfig{GeneralPerMinute: limit}}).Routes()
}

func TestPremieresHandler(t *testing.T) {
	today := time.Now().UTC()
	date := func(offset int) string { return today.AddDate(0, 0, offset).Format(time.DateOnly) }
	query := func(from, to int) string { return "?from=" + date(from) + "&to=" + date(to) }
	router := premieresRouter(premieresStub{}, 0)

	for _, tc := range []struct {
		method, query string
		status        int
	}{
		{http.MethodGet, query(0, 44), http.StatusOK},
		{http.MethodGet, query(-60, -50) + "&type=all", http.StatusOK},
		{http.MethodGet, query(360, 370) + "&type=tv", http.StatusOK},
		{http.MethodGet, query(0, 0) + "&type=movie", http.StatusOK},
		{http.MethodGet, query(0, 45), http.StatusBadRequest},
		{http.MethodGet, query(-61, -50), http.StatusBadRequest},
		{http.MethodGet, query(360, 371), http.StatusBadRequest},
		{http.MethodGet, query(2, 1), http.StatusBadRequest},
		{http.MethodGet, query(0, 1) + "&type=person", http.StatusBadRequest},
		{http.MethodGet, "?from=" + date(0), http.StatusBadRequest},
		{http.MethodGet, "?to=" + date(0), http.StatusBadRequest},
		{http.MethodGet, "?from=2027-02-30&to=2027-03-01", http.StatusBadRequest},
		{http.MethodPost, query(0, 1), http.StatusMethodNotAllowed},
	} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(tc.method, "/premieres"+tc.query, nil))
		if rec.Code != tc.status {
			t.Fatalf("%s %s: status=%d body=%s", tc.method, tc.query, rec.Code, rec.Body.String())
		}
	}

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/premieres"+query(-7, 7)+"&type=movie", nil))
	if body := strings.TrimSpace(rec.Body.String()); body != `{"items":[]}` {
		t.Fatalf("empty range: %s", body)
	}
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/premieres"+query(-7, 7), nil))
	if body := rec.Body.String(); !strings.Contains(body, `"items":[{"id":1,"mediaType":"tv","title":"T"`) || strings.Contains(body, "partial") {
		t.Fatalf("body=%s", body)
	}

	rec = httptest.NewRecorder()
	premieresRouter(premieresStub{down: true}, 0).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/premieres"+query(0, 1), nil))
	if rec.Code != http.StatusServiceUnavailable || strings.Contains(rec.Body.String(), "upstream is down") {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
}

// /premieres shares the general limit with its public neighbours.
func TestPremieresAreRateLimitedAsGeneral(t *testing.T) {
	router := premieresRouter(premieresStub{}, 1)
	status := func(path string) int {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec.Code
	}
	status("/premieres")
	if first, second := status("/premieres"), status("/upcoming"); first != http.StatusTooManyRequests || second != http.StatusTooManyRequests {
		t.Fatalf("premieres=%d upcoming=%d", first, second)
	}
}
