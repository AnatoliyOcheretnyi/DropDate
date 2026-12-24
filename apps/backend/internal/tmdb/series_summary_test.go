package tmdb

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSeriesSummary(t *testing.T) {
	for name, tc := range map[string]struct{ name, translations, want string }{
		"uk translation":            {"Original", `{"iso_639_1":"uk","data":{"name":"Назва"}}`, "Назва"},
		"localized name":            {"Локальна", ``, "Локальна"},
		"english over the original": {"Original", `{"iso_639_1":"en","data":{"name":"English"}}`, "English"},
		"original as a last resort": {"Original", ``, "Original"},
	} {
		calls := 0
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls++
			if r.URL.Path != "/tv/7" || r.URL.Query().Get("append_to_response") != "translations" {
				t.Errorf("unexpected request %s", r.URL)
			}
			io.WriteString(w, `{"name":"`+tc.name+`","original_name":"Original","original_language":"ja","status":"Ended","poster_path":"/p.jpg",
				"seasons":[{"season_number":0,"episode_count":2},{"season_number":1,"episode_count":0}],
				"last_episode_to_air":{"season_number":1,"episode_number":3,"air_date":"2026-01-01"},"next_episode_to_air":null,
				"translations":{"translations":[`+tc.translations+`]}}`)
		}))
		client := &Client{baseURL: server.URL, httpClient: server.Client(), token: "test"}
		got, err := client.SeriesSummary(t.Context(), 7)
		server.Close()
		if err != nil || got.Title != tc.want || calls != 1 {
			t.Errorf("%s: %q, calls %d, err %v", name, got.Title, calls, err)
		}
		if len(got.Seasons) != 2 || got.Last == nil || got.Last.EpisodeNumber != 3 || got.Next != nil || got.PosterURL == "" || got.Status != "Ended" {
			t.Errorf("%s: parsed %+v", name, got)
		}
	}
}

// last_episode_to_air may be a special; Last must stay the regular boundary.
func TestSeriesSummaryLastSpecial(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/tv/7":
			io.WriteString(w, `{"name":"N","status":"Returning Series",
				"seasons":[{"season_number":0,"episode_count":3},{"season_number":1,"episode_count":2},{"season_number":2,"episode_count":2}],
				"last_episode_to_air":{"season_number":0,"episode_number":3,"air_date":"2026-01-01"}}`)
		case "/tv/7/season/2":
			io.WriteString(w, `{"episodes":[{"episode_number":1,"air_date":"2999-01-01"},{"episode_number":2,"air_date":""}]}`)
		case "/tv/7/season/1":
			io.WriteString(w, `{"episodes":[{"episode_number":1,"air_date":"2020-01-01"},{"episode_number":2,"air_date":"2020-01-08"}]}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client := &Client{baseURL: server.URL, httpClient: server.Client(), token: "test"}
	got, err := client.SeriesSummary(t.Context(), 7)
	if err != nil || got.Last == nil || got.Last.SeasonNumber != 1 || got.Last.EpisodeNumber != 2 {
		t.Fatalf("last: %+v, err %v", got.Last, err)
	}
}
