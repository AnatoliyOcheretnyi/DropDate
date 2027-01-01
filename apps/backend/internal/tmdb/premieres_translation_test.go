package tmdb_test

import (
	"context"
	"io"
	"log"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/tmdb"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestPremieresStoredMachineTitleKeepsHigherThreshold(t *testing.T) {
	client, err := tmdb.NewClient(&http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		body := `{"results":[]}`
		if r.URL.Path == "/3/discover/movie" && r.URL.Query().Get("page") == "1" {
			body = `{"results":[
				{"id":1,"title":"Obscure Noise","original_title":"Obscure Noise","original_language":"en","popularity":2.5,"release_date":"2027-03-02","poster_path":"/p.jpg"},
				{"id":2,"title":"Тиха ріка","original_title":"Quiet River","original_language":"en","popularity":2.5,"release_date":"2027-03-02","poster_path":"/q.jpg"}
			]}`
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}, "test")
	if err != nil {
		t.Fatal(err)
	}
	if err := client.ConfigureTitleCatalog(filepath.Join(t.TempDir(), "catalog.json"), ""); err != nil {
		t.Fatal(err)
	}
	tmdb.EnableTestTitleTranslation(client, func(context.Context, []string) ([]string, error) {
		return []string{"Невідомий шум"}, nil
	})
	ctx := context.Background()
	stored := client.LocalizeTitles(ctx, []tmdb.Suggestion{{ID: 1, MediaType: "movie", Title: "Obscure Noise"}})
	if stored[0].Title != "Невідомий шум" {
		t.Fatalf("stored title = %q", stored[0].Title)
	}
	service := release.NewService(nil, release.NewTMDBSuggestionProvider(client).(release.SuggestionProvider), log.New(io.Discard, "", 0))
	from := time.Date(2027, 3, 1, 0, 0, 0, 0, time.UTC)
	items, partial, err := service.Premieres(ctx, from, from.AddDate(0, 0, 6), "movie")
	if err != nil || partial || len(items) != 1 || items[0].Title != "Тиха ріка" {
		t.Fatalf("items=%v partial=%v err=%v", items, partial, err)
	}
}

// A premiere request never waits for the title model: the name arrives later.
func TestPremieresAnswerWhileTheTitleModelIsBusy(t *testing.T) {
	client, err := tmdb.NewClient(&http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		body := `{"results":[]}`
		q := r.URL.Query()
		if r.URL.Path == "/3/discover/movie" && q.Get("region") == "" && q.Get("page") == "1" {
			body = `{"results":[{"id":1,"title":"Waiting Film","popularity":10,"original_title":"Waiting Film","original_language":"en","release_date":"2027-03-02","poster_path":"/p.jpg"}]}`
		}
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}, "test")
	if err != nil {
		t.Fatal(err)
	}
	if err := client.ConfigureTitleCatalog(filepath.Join(t.TempDir(), "catalog.json"), ""); err != nil {
		t.Fatal(err)
	}
	model := make(chan struct{})
	tmdb.EnableTestTitleTranslation(client, func(ctx context.Context, titles []string) ([]string, error) {
		select {
		case <-model:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
		out := make([]string, len(titles))
		for i := range out {
			out[i] = "Фільм, що чекав"
		}
		return out, nil
	})
	service := release.NewService(nil, release.NewTMDBSuggestionProvider(client).(release.SuggestionProvider), log.New(io.Discard, "", 0))
	title := func() string {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		from := time.Date(2027, 3, 1, 0, 0, 0, 0, time.UTC)
		items, partial, err := service.Premieres(ctx, from, from.AddDate(0, 0, 6), "movie")
		if err != nil || partial || len(items) != 1 {
			t.Fatalf("items=%v partial=%v err=%v", items, partial, err)
		}
		return items[0].Title
	}
	if got := title(); got != "Waiting Film" {
		t.Fatalf("first answer: %q", got)
	}
	close(model)
	for deadline := time.Now().Add(8 * time.Second); title() != "Фільм, що чекав"; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("title stayed %q", title())
		}
	}
}
