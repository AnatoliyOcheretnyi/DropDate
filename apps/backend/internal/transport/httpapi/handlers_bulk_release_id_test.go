package httpapi

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/tmdb"
)

type fakeTMDB map[string]string

func (f fakeTMDB) RoundTrip(r *http.Request) (*http.Response, error) {
	body, ok := f[strings.TrimPrefix(r.URL.Path, "/3")]
	status := http.StatusOK
	if !ok {
		body, status = `{}`, http.StatusNotFound
	}
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(body)),
		Request:    r,
	}, nil
}

// The calendar asks by TMDB id. A title that TMDB has no date for must not get
// the date of another title that a search by name would find.
func TestBulkNextReleaseByIDNeverAnswersWithAnotherTitle(t *testing.T) {
	client, err := tmdb.NewClient(&http.Client{Transport: fakeTMDB{
		"/search/multi": `{"results":[{"id":101,"media_type":"movie","title":"M101"}]}`,
		"/movie/101":    `{"id":101,"title":"M101","release_date":"2099-03-10"}`,
		"/movie/106":    `{"id":106,"title":"M106","release_date":""}`,
		"/tv/206":       `{"id":206,"name":"S206","status":"In Production"}`,
	}}, "test-token")
	if err != nil {
		t.Fatal(err)
	}
	logger := log.New(io.Discard, "", 0)
	releases := release.NewService([]release.ReleaseProvider{release.NewTMDBProvider(client)}, nil, logger)
	server := NewServer(releases, nil, nil, nil, nil, nil, nil, nil, logger, ServerOptions{})

	request := httptest.NewRequest(http.MethodPost, "/bulk-next-release", strings.NewReader(`{"items":[
		{"clientId":"movie","title":"X106","tmdbId":106,"mediaType":"movie"},
		{"clientId":"series","title":"X206","tmdbId":206,"mediaType":"tv"},
		{"clientId":"own","title":"Інша назва","tmdbId":101,"mediaType":"movie"},
		{"clientId":"name","title":"M101"}]}`))
	response := httptest.NewRecorder()
	server.Routes().ServeHTTP(response, request)

	var payload struct {
		Results []bulkNextReleaseResult `json:"results"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil || len(payload.Results) != 4 {
		t.Fatalf("status %d, body %s, err %v", response.Code, response.Body, err)
	}
	for _, result := range payload.Results[:2] {
		if result.Info != nil || result.Error != "not found" {
			t.Errorf("%s: got info %+v, error %q; want not found", result.ClientID, result.Info, result.Error)
		}
	}
	// The title's own date still arrives, and a lookup without an id still searches.
	for _, result := range payload.Results[2:] {
		if result.Info == nil || result.Info.Title != "M101" {
			t.Errorf("%s: got info %+v, error %q; want M101", result.ClientID, result.Info, result.Error)
		}
	}
}
