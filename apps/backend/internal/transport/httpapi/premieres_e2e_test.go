package httpapi

import (
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/tmdb"
)

type premieresTransport func(*http.Request) (*http.Response, error)

func (f premieresTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// The whole path: HTTP request, handler, service, the real TMDB client and a
// fake TMDB behind it.
func TestPremieresThroughTheRealTMDBClient(t *testing.T) {
	day := time.Now().UTC().AddDate(0, 0, 10).Format(time.DateOnly)
	var mu sync.Mutex
	var calls []string
	transport := premieresTransport(func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		calls = append(calls, r.URL.Path+"?"+r.URL.RawQuery)
		mu.Unlock()
		q := r.URL.Query()
		within := func(field string) bool { return q.Get(field+".gte") <= day && day <= q.Get(field+".lte") }
		status, body := http.StatusOK, `{"results":[]}`
		switch r.URL.Path {
		case "/3/discover/movie":
			if q.Get("page") == "1" && q.Get("region") == "" && within("primary_release_date") {
				body = `{"results":[{"id":99,"adult":true,"title":"Adult","poster_path":"/a.jpg","release_date":"` + day + `","popularity":100},
					{"id":1,"title":"Світовий фільм","original_title":"Світовий фільм","original_language":"uk","release_date":"` + day + `","poster_path":"/p.jpg","backdrop_path":"/b.jpg","popularity":5},
					{"id":2,"title":"Без постера","original_language":"uk","release_date":"` + day + `","popularity":50}]}`
			}
		case "/3/movie/1/release_dates":
			body = `{"results":[]}`
		case "/3/discover/tv":
			if q.Get("page") == "1" && q.Get("air_date.gte") != "" && within("air_date") {
				body = `{"results":[{"id":3,"name":"Серіал","original_name":"Серіал","original_language":"uk","first_air_date":"2020-01-01","poster_path":"/s.jpg","popularity":4},
					{"id":4,"name":"Зламаний","original_name":"Зламаний","original_language":"uk","first_air_date":"2020-01-01","poster_path":"/z.jpg","popularity":1}]}`
			}
		case "/3/tv/3":
			body = `{"id":3,"name":"Серіал","original_name":"Серіал","original_language":"uk","overview":"Опис.","seasons":[
				{"season_number":2,"episode_count":8,"air_date":"` + day + `"},{"season_number":3,"episode_count":0,"air_date":"` + day + `"}]}`
		case "/3/tv/4":
			status, body = http.StatusInternalServerError, `{}`
		}
		return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	client, err := tmdb.NewClient(&http.Client{Transport: transport}, "test")
	if err != nil {
		t.Fatal(err)
	}
	logger := log.New(io.Discard, "", 0)
	service := release.NewService(nil, release.NewTMDBSuggestionProvider(client).(release.SuggestionProvider), logger)
	server := httptest.NewServer(NewServer(service, nil, nil, nil, nil, nil, nil, nil, logger, ServerOptions{}).Routes())
	defer server.Close()

	get := func() (int, string) {
		response, err := http.Get(server.URL + "/premieres?from=" + day + "&to=" + day)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		body, _ := io.ReadAll(response.Body)
		return response.StatusCode, strings.TrimSpace(string(body))
	}
	// One of two found seasons' checks fails for good: over the allowed share,
	// so the answer says it is partial.
	want := `{"items":[` +
		`{"id":1,"mediaType":"movie","title":"Світовий фільм","releaseDate":"` + day + `","posterUrl":"https://image.tmdb.org/t/p/w342/p.jpg","backdropUrl":"https://image.tmdb.org/t/p/w780/b.jpg","popularity":5},` +
		`{"id":3,"mediaType":"tv","title":"Серіал","releaseDate":"` + day + `","posterUrl":"https://image.tmdb.org/t/p/w342/s.jpg","backdropUrl":"","popularity":4,"season":2}` +
		`],"partial":true}`
	status, body := get()
	if status != http.StatusOK || body != want {
		t.Fatalf("status=%d body=%s\nwant %s", status, body, want)
	}

	mu.Lock()
	first := len(calls)
	for _, call := range calls {
		if !strings.Contains(call, "/release_dates") && !strings.Contains(call, "language=uk-UA") && !strings.Contains(call, "language=en") {
			t.Errorf("not asked in Ukrainian: %s", call)
		}
		if strings.HasPrefix(call, "/3/discover/") && !strings.Contains(call, "language=uk-UA") {
			t.Errorf("discover not in Ukrainian: %s", call)
		}
	}
	mu.Unlock()

	// The same request again is answered from memory.
	if status, again := get(); status != http.StatusOK || again != want {
		t.Fatalf("again: status=%d body=%s", status, again)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(calls) != first {
		t.Fatalf("the cached answer asked TMDB again: %v", calls[first:])
	}
}
