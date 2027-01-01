package games

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// frameCatalog answers Details with usable data for every list entry; breaks
// changes the answer for chosen ids.
type frameCatalog struct {
	stubCatalog
	breaks map[int]func(*release.Details)
	err    error
	calls  []int
}

func (c *frameCatalog) Details(_ context.Context, id int, mediaType string) (release.Details, error) {
	c.calls = append(c.calls, id)
	if c.err != nil {
		return release.Details{}, c.err
	}
	year := 0
	for _, film := range frameFilms {
		if film.id == id {
			year = film.year
		}
	}
	details := release.Details{
		ID:          id,
		Title:       "Фільм",
		MediaType:   mediaType,
		PosterURL:   "https://image.tmdb.org/t/p/w342/poster.jpg",
		BackdropURL: "https://image.tmdb.org/t/p/w780/still.jpg",
		ReleaseDate: time.Date(year, 3, 4, 0, 0, 0, 0, time.UTC).Format(time.DateOnly),
		Genres:      []string{"Драма", "", "Комедія"},
		VoteAverage: 7.5,
	}
	if change := c.breaks[id]; change != nil {
		change(&details)
	}
	return details, nil
}

// frameDay is a time whose UTC day starts the list at index.
func frameDay(index int) time.Time {
	number := 100*len(frameFilms) + index
	return time.Unix(int64(number)*86400, 0).UTC()
}

func frameID(t *testing.T, svc *Service, at time.Time) int {
	t.Helper()
	result, err := svc.Frame(context.Background(), at)
	if err != nil {
		t.Fatalf("Frame: %v", err)
	}
	if len(result.Items) != 1 {
		t.Fatalf("expected 1 item, got %d", len(result.Items))
	}
	return result.Items[0].AnswerID
}

func TestFrameFullResponse(t *testing.T) {
	svc := newTestService(&frameCatalog{})
	at := frameDay(0).Add(13 * time.Hour)

	result, err := svc.Frame(context.Background(), at)
	if err != nil {
		t.Fatalf("Frame: %v", err)
	}
	wantMeta := Meta{Mode: ModeFrame, Count: 1, GeneratedAt: at, Day: at.Format(time.DateOnly)}
	if result.Meta != wantMeta {
		t.Fatalf("meta = %+v, want %+v", result.Meta, wantMeta)
	}
	question := result.Items[0]
	film := frameFilms[0]
	if question.ID != "q_01" || question.Mode != ModeFrame || question.Prompt != "Що це за фільм?" ||
		question.AnswerID != film.id || question.Options != nil || question.Items != nil {
		t.Fatalf("question = %+v", question)
	}
	card := question.Card
	if card.TMDBID != film.id || card.MediaType != "movie" || card.Title != "Фільм" ||
		card.Year != card.ReleaseDate[:4] || card.BackdropURL == "" || card.PosterURL == "" ||
		card.Rating != 7.5 || !slices.Equal(card.Genres, []string{"Драма", "Комедія"}) {
		t.Fatalf("card = %+v", card)
	}
}

func TestFrameChangesAtUTCMidnight(t *testing.T) {
	svc := newTestService(&frameCatalog{})
	start := frameDay(3)
	kyiv := time.FixedZone("UTC+3", 3*3600)

	first := frameID(t, svc, start)
	if first != frameFilms[3].id {
		t.Fatalf("film = %d, want %d", first, frameFilms[3].id)
	}
	for _, at := range []time.Time{
		start.Add(24*time.Hour - time.Second),
		// Already the next calendar day in this zone, still the same in UTC.
		start.Add(22 * time.Hour).In(kyiv),
	} {
		result, err := svc.Frame(context.Background(), at)
		if err != nil {
			t.Fatalf("Frame: %v", err)
		}
		if result.Items[0].AnswerID != first || result.Meta.Day != start.Format(time.DateOnly) {
			t.Fatalf("at %s: film %d day %s", at, result.Items[0].AnswerID, result.Meta.Day)
		}
	}
	if next := frameID(t, svc, start.Add(24*time.Hour)); next != frameFilms[4].id {
		t.Fatalf("next day film = %d, want %d", next, frameFilms[4].id)
	}
}

func TestFrameIgnoresCatalogLists(t *testing.T) {
	at := frameDay(10)
	quiet := frameID(t, newTestService(&frameCatalog{}), at)
	busy := &frameCatalog{stubCatalog: stubCatalog{
		popular:  movieSuggestions(2001, 2002),
		trending: movieSuggestions(2003, 2004),
	}}
	if got := frameID(t, newTestService(busy), at); got != quiet {
		t.Fatalf("film changed with the lists: %d != %d", got, quiet)
	}
}

func TestFrameSkipsUnusableData(t *testing.T) {
	broken := map[string]func(*release.Details){
		"title":      func(d *release.Details) { d.Title = " " },
		"backdrop":   func(d *release.Details) { d.BackdropURL = "" },
		"genres":     func(d *release.Details) { d.Genres = []string{""} },
		"date":       func(d *release.Details) { d.ReleaseDate = "" },
		"other year": func(d *release.Details) { d.ReleaseDate = "1800-01-01" },
	}
	for name, change := range broken {
		t.Run(name, func(t *testing.T) {
			// The last entry, so the walk also wraps to the start of the list.
			last := len(frameFilms) - 1
			// Not a neighbour, or the same film would be served two days in a row.
			want := frameFilms[len(frameFilms)/frameMaxSteps-1].id
			catalog := &frameCatalog{breaks: map[int]func(*release.Details){frameFilms[last].id: change}}
			if got := frameID(t, newTestService(catalog), frameDay(last)); got != want {
				t.Fatalf("film = %d, want %d", got, want)
			}
		})
	}
}

func TestFrameStopsAfterTheStepLimit(t *testing.T) {
	breaks := map[int]func(*release.Details){}
	for _, film := range frameFilms {
		breaks[film.id] = func(d *release.Details) { d.BackdropURL = "" }
	}
	catalog := &frameCatalog{breaks: breaks}

	result, err := newTestService(catalog).Frame(context.Background(), frameDay(0))
	if err != nil {
		t.Fatalf("Frame: %v", err)
	}
	if len(result.Items) != 0 || result.Meta.Count != 0 || result.Meta.Day == "" || len(catalog.calls) != frameMaxSteps {
		t.Fatalf("items=%d meta=%+v calls=%d", len(result.Items), result.Meta, len(catalog.calls))
	}
}

func TestFrameDetailsErrorIsNotReplaced(t *testing.T) {
	failure := errors.New("tmdb down")
	catalog := &frameCatalog{err: failure}

	if _, err := newTestService(catalog).Frame(context.Background(), frameDay(0)); !errors.Is(err, failure) {
		t.Fatalf("err = %v", err)
	}
	if !slices.Equal(catalog.calls, []int{frameFilms[0].id}) {
		t.Fatalf("calls = %v", catalog.calls)
	}
}

func TestFrameWithoutCatalog(t *testing.T) {
	result, err := newTestService(nil).Frame(context.Background(), frameDay(0))
	if err != nil || result.Items == nil || len(result.Items) != 0 || result.Meta.Day == "" {
		t.Fatalf("result = %+v, err = %v", result, err)
	}
}

func TestGenerateRefusesFrame(t *testing.T) {
	catalog := &frameCatalog{stubCatalog: stubCatalog{popular: movieSuggestions(2001, 2002)}}
	if _, err := newTestService(catalog).Generate(context.Background(), ModeFrame, 1); err == nil {
		t.Fatal("expected an error")
	}
	if len(catalog.calls) != 0 {
		t.Fatalf("calls = %v", catalog.calls)
	}
}

func TestOtherModesHaveNoGenresOrDay(t *testing.T) {
	years := []int{2001, 2005, 2010, 2015, 2020, 2022}
	details := datedDetails(years...)
	for id, d := range details {
		d.Genres, d.BackdropURL = []string{"Драма"}, "still.jpg"
		details[id] = d
	}
	result, err := newTestService(stubCatalog{popular: movieSuggestions(years...), details: details}).
		Generate(context.Background(), ModePoster, 1)
	if err != nil || len(result.Items) != 1 {
		t.Fatalf("result = %+v, err = %v", result, err)
	}
	body, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(body), `"genres"`) || strings.Contains(string(body), `"day"`) {
		t.Fatalf("new fields leaked: %s", body)
	}
}

func TestFrameFilmList(t *testing.T) {
	if len(frameFilms) < 200 {
		t.Fatalf("list has %d films", len(frameFilms))
	}
	seen := map[int]bool{}
	for _, film := range frameFilms {
		switch film.id {
		case 77338, 86837, 219:
			t.Errorf("unsearchable film %d", film.id)
		case 408:
			if film.year != 1938 {
				t.Errorf("408 year = %d", film.year)
			}
		}
		if film.id <= 0 || seen[film.id] || film.year < 1895 || film.year > 2026 {
			t.Fatalf("bad entry %+v", film)
		}
		seen[film.id] = true
	}
	if mode, ok := SupportedMode("frame"); !ok || mode != ModeFrame {
		t.Fatal("frame is not a supported mode")
	}
}
