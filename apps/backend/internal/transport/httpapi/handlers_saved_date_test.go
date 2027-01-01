package httpapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/auth"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/saved"
)

type savedAuth struct{ AuthService }

func (savedAuth) ParseAccessToken(string) (string, error) { return "user", nil }
func (savedAuth) GetByID(context.Context, string) (auth.User, error) {
	return auth.User{ID: "user"}, nil
}

type savedDetails struct {
	savedTitleLocalizer
	details  release.Details
	err      error
	deadline *time.Time
}

func (s savedDetails) Details(ctx context.Context, _ int, _ string) (release.Details, error) {
	if s.deadline != nil {
		*s.deadline, _ = ctx.Deadline()
	}
	return s.details, s.err
}
func (savedDetails) Recommendations(context.Context, int, string, int) ([]release.Suggestion, error) {
	return nil, nil
}

// upsertRecorder is a database that accepts saved-title upserts and remembers
// the date and the deadline of each one.
type upsertRecorder struct {
	dates     []any
	statuses  []any
	deadlines []time.Time
}

func (d *upsertRecorder) Connect(context.Context) (driver.Conn, error) { return d, nil }
func (d *upsertRecorder) Driver() driver.Driver                        { return nil }
func (d *upsertRecorder) Prepare(string) (driver.Stmt, error)          { return nil, errors.New("unused") }
func (d *upsertRecorder) Close() error                                 { return nil }
func (d *upsertRecorder) Begin() (driver.Tx, error)                    { return nil, errors.New("unused") }

func (d *upsertRecorder) QueryContext(ctx context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	if !strings.Contains(query, "insert into saved_titles") {
		return &stubRows{columns: 2}, nil // no earlier stats
	}
	deadline, _ := ctx.Deadline()
	d.deadlines = append(d.deadlines, deadline)
	d.dates = append(d.dates, args[5].Value)
	d.statuses = append(d.statuses, args[6].Value)
	now := time.Now()
	return &stubRows{columns: 19, row: []driver.Value{
		"id", "user", args[1].Value, args[2].Value, args[3].Value, args[4].Value, args[5].Value, args[6].Value,
		nil, nil, nil, int64(0), nil, nil, nil, nil, "", now, now,
	}}, nil
}

type stubRows struct {
	columns int
	row     []driver.Value
}

func (r *stubRows) Columns() []string { return make([]string, r.columns) }
func (r *stubRows) Close() error      { return nil }
func (r *stubRows) Next(dest []driver.Value) error {
	if r.row == nil {
		return io.EOF
	}
	copy(dest, r.row)
	r.row = nil
	return nil
}

func postSaved(t *testing.T, provider savedDetails, body string) (*upsertRecorder, *httptest.ResponseRecorder) {
	t.Helper()
	recorder := &upsertRecorder{}
	db := sql.OpenDB(recorder)
	t.Cleanup(func() { db.Close() })
	server := &Server{
		auth:     savedAuth{},
		saved:    saved.NewService(saved.NewStore(db)),
		releases: release.NewService(nil, provider, nil),
	}
	server.logger = log.New(io.Discard, "", 0)
	request := httptest.NewRequest(http.MethodPost, "/saved", strings.NewReader(body))
	request.Header.Set("Authorization", "Bearer test")
	response := httptest.NewRecorder()
	server.handleSavedUpsert(response, request)
	return recorder, response
}

func TestSavedUpsertFillsDateFromDetails(t *testing.T) {
	var detailsDeadline time.Time
	date := time.Now().UTC().AddDate(0, 1, 0).Format(time.DateOnly)
	recorder, response := postSaved(t,
		savedDetails{details: release.Details{ReleaseDate: date}, deadline: &detailsDeadline},
		`{"tmdbId":1,"mediaType":"movie","title":"Фільм","nextRelease":"","status":"released"}`)

	want := date + "T00:00:00Z"
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"nextRelease":"`+want+`"`) {
		t.Fatalf("status %d, body %s, want date %s", response.Code, response.Body, want)
	}
	if len(recorder.dates) != 2 || recorder.dates[0] != nil || recorder.statuses[1] != "upcoming" {
		t.Fatalf("writes: dates %v, statuses %v", recorder.dates, recorder.statuses)
	}
	// TMDB has its own budget, and the second write does not share the clock
	// that started before TMDB was asked.
	if until := time.Until(detailsDeadline); detailsDeadline.IsZero() || until > 4*time.Second {
		t.Fatalf("details deadline in %v", until)
	}
	if !recorder.deadlines[1].After(recorder.deadlines[0]) {
		t.Fatalf("second write reused the first deadline: %v", recorder.deadlines)
	}
}

func TestSavedUpsertSurvivesFailingDetails(t *testing.T) {
	recorder, response := postSaved(t,
		savedDetails{err: errors.New("tmdb down")},
		`{"tmdbId":1,"mediaType":"movie","title":"Фільм"}`)
	if response.Code != http.StatusOK || len(recorder.dates) != 1 {
		t.Fatalf("status %d, writes %d, body %s", response.Code, len(recorder.dates), response.Body)
	}
}

func TestSavedUpsertReadsClientDate(t *testing.T) {
	for input, want := range map[string]string{
		"2027-09-30T12:00:00Z": "2027-09-30T12:00:00Z",
		"2027-09-30":           "2027-09-30T00:00:00Z",
		"":                     "",
		"soon":                 "",
		"0001-01-01T00:00:00Z": "",
		"1899-12-31":           "",
	} {
		recorder, response := postSaved(t, savedDetails{err: errors.New("tmdb down")},
			`{"tmdbId":1,"mediaType":"movie","title":"Фільм","nextRelease":"`+input+`"}`)
		if response.Code != http.StatusOK {
			t.Fatalf("%q: status %d", input, response.Code)
		}
		got := ""
		if value, ok := recorder.dates[0].(time.Time); ok {
			got = value.Format(time.RFC3339)
		}
		if got != want {
			t.Errorf("%q: wrote %q, want %q", input, got, want)
		}
	}
}

func TestApplySavedDetails(t *testing.T) {
	now := time.Date(2027, 1, 15, 23, 0, 0, 0, time.UTC)
	client := time.Date(2028, 5, 1, 0, 0, 0, 0, time.UTC)
	series := release.Details{FirstAirDate: "2020-01-01", LastAirDate: "2026-12-01", ReleaseDate: "2020-01-01"}
	nextEpisode := series
	nextEpisode.NextAirDate = "2027-02-01"
	for name, tc := range map[string]struct {
		mediaType    string
		details      release.Details
		client       *time.Time
		date, status string
	}{
		"future movie":          {"movie", release.Details{ReleaseDate: "2027-09-30"}, nil, "2027-09-30", "upcoming"},
		"movie out today":       {"movie", release.Details{ReleaseDate: "2027-01-15"}, nil, "2027-01-15", "upcoming"},
		"past movie":            {"movie", release.Details{ReleaseDate: "2027-01-14"}, nil, "2027-01-14", "released"},
		"series, next episode":  {"tv", nextEpisode, nil, "2027-02-01", "upcoming"},
		"series, no next one":   {"tv", series, nil, "", "released"},
		"client date kept":      {"movie", release.Details{ReleaseDate: "2027-09-30"}, &client, "2028-05-01", "released"},
		"bad TMDB date":         {"movie", release.Details{ReleaseDate: "2027"}, nil, "", "released"},
		"TMDB date before 1900": {"movie", release.Details{ReleaseDate: "0001-01-01"}, nil, "", "released"},
	} {
		input := saved.UpsertInput{MediaType: tc.mediaType, Status: "released", NextRelease: tc.client}
		got := applySavedDetails(input, tc.details, tc.client != nil, now)
		date := ""
		if got.NextRelease != nil {
			date = got.NextRelease.Format(time.DateOnly)
		}
		if date != tc.date || got.Status != tc.status {
			t.Errorf("%s: %q %q, want %q %q", name, date, got.Status, tc.date, tc.status)
		}
	}
}

// datedInUkraine also knows when Ukrainian cinemas open the film.
type datedInUkraine struct {
	savedDetails
	local string
	down  error
}

func (d datedInUkraine) UkrainianReleaseDate(context.Context, int) (string, error) {
	return d.local, d.down
}

func TestSavedAndDetailsUseThePremiereDate(t *testing.T) {
	day := func(offset int) string { return time.Now().UTC().AddDate(0, 0, offset).Format(time.DateOnly) }
	general, local := day(30), day(31)
	film := savedDetails{details: release.Details{ID: 1, Title: "Фільм", MediaType: "movie", ReleaseDate: general}}
	for name, tc := range map[string]struct {
		down error
		want string
	}{
		"Ukrainian date": {nil, local},
		"lookup fails":   {errors.New("down"), general},
	} {
		provider := datedInUkraine{film, local, tc.down}

		recorder := &upsertRecorder{}
		db := sql.OpenDB(recorder)
		t.Cleanup(func() { db.Close() })
		server := &Server{
			auth:     savedAuth{},
			saved:    saved.NewService(saved.NewStore(db)),
			releases: release.NewService(nil, provider, nil),
			logger:   log.New(io.Discard, "", 0),
		}
		request := httptest.NewRequest(http.MethodPost, "/saved", strings.NewReader(`{"tmdbId":1,"mediaType":"movie","title":"Фільм"}`))
		request.Header.Set("Authorization", "Bearer test")
		response := httptest.NewRecorder()
		server.handleSavedUpsert(response, request)
		if !strings.Contains(response.Body.String(), `"nextRelease":"`+tc.want+`T00:00:00Z"`) {
			t.Errorf("%s, saved: %s", name, response.Body)
		}

		response = httptest.NewRecorder()
		server.releases = release.NewService([]release.ReleaseProvider{byID{general}}, provider, nil)
		server.bulkNextReleaseHandler(response, httptest.NewRequest(http.MethodPost, "/bulk-next-release",
			strings.NewReader(`{"items":[{"clientId":"a","tmdbId":1,"mediaType":"movie"}]}`)))
		if !strings.Contains(response.Body.String(), `"nextRelease":"`+tc.want+`T00:00:00Z"`) {
			t.Errorf("%s, bulk: %d %s", name, response.Code, response.Body)
		}

		response = httptest.NewRecorder()
		server.detailsHandler(response, httptest.NewRequest(http.MethodGet, "/details?tmdbId=1&mediaType=movie", nil))
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"releaseDate":"`+tc.want+`"`) {
			t.Errorf("%s, details: %d %s", name, response.Code, response.Body)
		}
	}
}

// byID knows the general date of the film.
type byID struct{ general string }

func (byID) Name() string { return "tmdb" }
func (p byID) NextRelease(context.Context, string) (release.Info, error) {
	date, err := time.Parse(time.DateOnly, p.general)
	return release.Info{Type: "movie", NextRelease: date}, err
}
func (p byID) LookupByID(ctx context.Context, _ int, _ string) (release.Info, error) {
	return p.NextRelease(ctx, "")
}
