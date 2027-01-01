package tmdb

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"testing"
)

func TestUkrainianReleaseDate(t *testing.T) {
	bodies := map[string]string{
		// The earliest wide release wins over an earlier limited one; other
		// countries, premieres and digital releases are not cinema releases here.
		"/movie/1/release_dates": `{"results":[{"iso_3166_1":"US","release_dates":[{"type":3,"release_date":"2026-01-01T00:00:00.000Z"}]},
			{"iso_3166_1":"UA","release_dates":[{"type":2,"release_date":"2026-10-01T00:00:00.000Z"},{"type":3,"release_date":"2026-11-12T00:00:00.000Z"},{"type":3,"release_date":"2026-11-05T00:00:00.000Z"},{"type":4,"release_date":"2026-09-01T00:00:00.000Z"}]}]}`,
		"/movie/2/release_dates": `{"results":[{"iso_3166_1":"UA","release_dates":[{"type":2,"release_date":"2026-10-08T00:00:00.000Z"},{"type":2,"release_date":"2026-10-01T00:00:00.000Z"}]}]}`,
		"/movie/3/release_dates": `{"results":[{"iso_3166_1":"UA","release_dates":[{"type":1,"release_date":"2026-10-08T00:00:00.000Z"},{"type":6,"release_date":""}]}]}`,
	}
	client := localizedTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		body, ok := bodies[r.URL.Path]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		fmt.Fprint(w, body)
	})
	for id, want := range map[int]string{1: "2026-11-05", 2: "2026-10-01", 3: ""} {
		got, err := client.UkrainianReleaseDate(context.Background(), id)
		if err != nil || got != want {
			t.Fatalf("film %d: %q %v, want %q", id, got, err, want)
		}
	}
	if _, err := client.UkrainianReleaseDate(context.Background(), 4); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown film: %v", err)
	}
}

func TestWithoutMachineTranslationSpendsNothingButAppliesStoredNames(t *testing.T) {
	client := localizedTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/discover/tv":
			fmt.Fprint(w, `{"results":[{"id":7,"name":"Stored","original_name":"Stored","original_language":"en"},{"id":8,"name":"Waiting","original_name":"Waiting","original_language":"en"},{"id":9,"name":"1923","original_name":"1923","original_language":"en"}]}`)
		case "/tv/8":
			fmt.Fprint(w, `{"id":8,"name":"Waiting","original_name":"Waiting","original_language":"en","overview":"A synopsis.","translations":{"translations":[]}}`)
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
		}
	})
	if err := client.ConfigureTitleCatalog(filepath.Join(t.TempDir(), "catalog.json"), ""); err != nil {
		t.Fatal(err)
	}
	spent := 0
	enableTestTranslation(client, func(context.Context, translationInput) (translationInput, error) {
		spent++
		return translationInput{}, errors.New("unexpected")
	})
	client.machine.translateTitles = func(context.Context, []string) ([]string, error) {
		spent++
		return nil, errors.New("unexpected")
	}
	client.catalog.entries["tv:7"] = catalogEntry{Translation: &translatedText{SourceTitle: "Stored", OriginalTitle: "Stored", Title: "Збережена назва"}}

	ctx := WithoutMachineTranslation(context.Background())
	items, err := client.Discover(ctx, DiscoverParams{MediaType: "tv"})
	if err != nil || len(items) != 3 || items[0].Title != "Збережена назва" || items[1].Title != "Waiting" {
		t.Fatalf("discover: %+v %v", items, err)
	}
	if _, err := client.DetailsByID(ctx, 8, "tv"); err != nil {
		t.Fatal(err)
	}
	if spent != 0 {
		t.Fatalf("spent %d translations", spent)
	}
	pending := client.PendingMachineTitles([]Suggestion{
		{ID: 7, MediaType: "tv", Title: "Stored"},
		{ID: 8, MediaType: "tv", Title: "Waiting"},
		{ID: 9, MediaType: "tv", Title: "1923"},
		{ID: 10, MediaType: "tv", Title: "Українська назва"},
	})
	if len(pending) != 1 || pending[0].ID != 8 {
		t.Fatalf("pending: %+v", pending)
	}

	// The background translator asks through LocalizeTitles, and what it got is
	// no longer pending.
	client.machine.translateTitles = func(context.Context, []string) ([]string, error) {
		return []string{"Перекладена назва"}, nil
	}
	localized := client.LocalizeTitles(context.Background(), pending)
	if localized[0].Title != "Перекладена назва" || len(client.PendingMachineTitles(pending)) != 0 {
		t.Fatalf("localized: %+v", localized)
	}
	client.catalog.entries["tv:8"] = catalogEntry{}
	client.machine.translateTitles = func(context.Context, []string) ([]string, error) {
		spent++
		return []string{"Назва"}, nil
	}

	// Without the mark a list is translated as before.
	if _, err := client.Discover(context.Background(), DiscoverParams{MediaType: "tv"}); err != nil || spent == 0 {
		t.Fatalf("ordinary list spent %d: %v", spent, err)
	}
}

func TestDiscoverReleaseAndAirDateFilters(t *testing.T) {
	var query string
	client := localizedTestClient(t, func(w http.ResponseWriter, r *http.Request) {
		query = r.URL.RawQuery
		fmt.Fprint(w, `{"results":[{"id":1,"title":"Назва","release_date":"2026-10-01","backdrop_path":"/b.jpg"}]}`)
	})
	for _, tc := range []struct {
		params DiscoverParams
		want   string
	}{
		{DiscoverParams{ReleaseDateGTE: "a", ReleaseDateLTE: "b"},
			"include_adult=false&language=uk-UA&page=1&primary_release_date.gte=a&primary_release_date.lte=b&sort_by=popularity.desc"},
		{DiscoverParams{MediaType: "movie", Region: "UA", WithReleaseType: "3|2", ReleaseDateGTE: "a", ReleaseDateLTE: "b", AirDateGTE: "c"},
			"include_adult=false&language=uk-UA&page=1&region=UA&release_date.gte=a&release_date.lte=b&sort_by=popularity.desc&with_release_type=3%7C2"},
		{DiscoverParams{MediaType: "tv", Region: "UA", WithReleaseType: "3", AirDateGTE: "c", AirDateLTE: "d"},
			"air_date.gte=c&air_date.lte=d&include_adult=false&language=uk-UA&page=1&sort_by=popularity.desc"},
	} {
		items, err := client.Discover(context.Background(), tc.params)
		if err != nil || query != tc.want {
			t.Fatalf("query=%q want %q err=%v", query, tc.want, err)
		}
		if items[0].ReleaseDate != "2026-10-01" || items[0].BackdropURL != buildBackdropURL("/b.jpg") {
			t.Fatalf("item: %+v", items[0])
		}
	}
}
