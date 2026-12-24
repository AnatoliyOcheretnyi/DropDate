package episodes

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

var testToday = time.Date(2026, 8, 29, 0, 0, 0, 0, time.UTC)

// at returns the time of the n-th action in a test.
func at(n int) time.Time { return testToday.Add(time.Duration(n) * time.Minute) }

func marked(n, season int, episodes ...int) []mark {
	out := []mark{}
	for _, e := range episodes {
		out = append(out, mark{epKey{season, e}, at(n)})
	}
	return out
}

func span(n, season, from, to int) []mark {
	out := []mark{}
	for e := from; e <= to; e++ {
		out = append(out, mark{epKey{season, e}, at(n)})
	}
	return out
}

// join applies marks in order; marking an episode again replaces its time.
func join(groups ...[]mark) []mark {
	latest := map[epKey]time.Time{}
	for _, g := range groups {
		for _, m := range g {
			latest[m.epKey] = m.At
		}
	}
	out := []mark{}
	for k, t := range latest {
		out = append(out, mark{k, t})
	}
	return out
}

// show builds metadata with seasons 1..n of the given lengths, all aired.
func show(status string, lengths ...int) *release.SeriesSummary {
	m := &release.SeriesSummary{Status: status}
	for i, n := range lengths {
		m.Seasons = append(m.Seasons, release.SeriesSeason{SeasonNumber: i + 1, EpisodeCount: n})
		if n > 0 {
			m.Last = &release.SeriesEpisode{Season: i + 1, Episode: n}
		}
	}
	return m
}

func withNext(m *release.SeriesSummary, season, episode, days int) *release.SeriesSummary {
	m.Next = &release.SeriesEpisode{Season: season, Episode: episode, AirDate: testToday.AddDate(0, 0, days).Format(airDateLayout)}
	return m
}

func withSpecials(m *release.SeriesSummary, n int) *release.SeriesSummary {
	m.Seasons = append(m.Seasons, release.SeriesSeason{EpisodeCount: n})
	return m
}

func describe(r resolved) string {
	if !r.InProgress {
		if r.Completed {
			return "out completed"
		}
		return "out"
	}
	out := fmt.Sprintf("S%dE%d %s", r.Current.Season, r.Current.Episode, r.Availability)
	if r.AirDate != "" {
		out += " " + r.AirDate
	}
	if r.Rewatch {
		out += " rewatch"
	}
	return out
}

func pos(n, season, episode int, rewatch bool) trackRow {
	return trackRow{statusInProgress, at(n), &epKey{season, episode}, at(n), rewatch, nil}
}

func TestResolve(t *testing.T) {
	ended := func() *release.SeriesSummary { return show("Ended", 8, 8, 8, 8, 8) }
	running := func() *release.SeriesSummary { return show("Returning Series", 8, 8, 8) }
	cleared := trackRow{Status: statusCleared, StatusAt: at(5)}
	manual := trackRow{Status: statusInProgress, StatusAt: at(5)}
	allEnded := join(span(1, 1, 1, 8), span(2, 2, 1, 8))

	for name, tc := range map[string]struct {
		marks []mark
		row   trackRow
		meta  *release.SeriesSummary
		want  string
	}{
		"only S3E5":                        {marked(1, 3, 5), trackRow{}, ended(), "S3E6 aired"},
		"older seasons filled later":       {join(span(1, 3, 1, 5), span(2, 1, 1, 8), span(3, 2, 1, 8)), trackRow{}, ended(), "S3E6 aired"},
		"never an already watched episode": {join(marked(1, 1, 3), marked(2, 1, 2)), trackRow{}, ended(), "S1E4 aired"},
		"nothing marked":                   {nil, trackRow{}, ended(), "out"},
		"manual without marks":             {nil, manual, ended(), "S1E1 aired"},
		"cleared":                          {marked(1, 1, 1), cleared, ended(), "out"},
		"cleared without marks":            {nil, cleared, ended(), "out"},
		"marked after clearing":            {marked(6, 1, 1), cleared, ended(), "S1E2 aired"},
		"manual stays without marks":       {nil, manual, running(), "S1E1 aired"},
		"ended S5 first then the rest": {join(span(1, 5, 1, 8), span(2, 1, 1, 8), span(3, 2, 1, 8), span(4, 3, 1, 8), span(5, 4, 1, 8)),
			trackRow{}, ended(), "out completed"},
		"ended with a gap after the latest": {join(span(1, 1, 3, 8), span(2, 2, 1, 8)), trackRow{}, show("Canceled", 8, 8), "S1E1 aired"},
		"old manual row then finished":      {allEnded, trackRow{Status: statusInProgress, StatusAt: at(0)}, show("Ended", 8, 8), "out completed"},
		"manual after finishing":            {allEnded, manual, show("Ended", 8, 8), "S1E1 aired rewatch"},
		"rewatch S2E3 marked": {join(span(1, 2, 1, 8), marked(7, 2, 3)), pos(5, 2, 3, true),
			show("Returning Series", 8, 8), "S2E4 aired rewatch"},
		"rewatch of a complete series":        {join(allEnded, marked(7, 1, 1)), pos(5, 1, 1, true), show("Ended", 8, 8), "S1E2 aired rewatch"},
		"rewatch by season button":            {join(allEnded, span(7, 1, 1, 8)), pos(5, 1, 1, true), show("Ended", 8, 8), "S2E1 aired rewatch"},
		"rewatch ends at the last aired":      {join(allEnded, marked(7, 2, 8)), pos(5, 2, 3, true), show("Ended", 8, 8), "out completed"},
		"position until a later mark":         {marked(1, 1, 1), pos(5, 3, 2, false), ended(), "S3E2 aired"},
		"mark after forward position":         {join(marked(1, 1, 1), marked(7, 3, 2)), pos(5, 3, 2, false), ended(), "S3E3 aired"},
		"specials only":                       {marked(1, 0, 1), trackRow{}, withSpecials(running(), 3), "S0E2 unknown"},
		"specials past the end":               {span(1, 0, 1, 3), trackRow{}, withSpecials(running(), 3), "S0E4 unknown"},
		"specials do not move":                {join(marked(1, 1, 2), marked(3, 0, 1)), trackRow{}, withSpecials(running(), 3), "S1E3 aired"},
		"returning without next season":       {join(span(1, 1, 1, 8), span(2, 2, 1, 8), span(3, 3, 1, 8)), trackRow{}, running(), "S4E1 upcoming"},
		"listed empty season":                 {join(span(1, 1, 1, 2), span(2, 2, 1, 2), span(3, 3, 1, 2)), trackRow{}, show("Returning Series", 2, 2, 2, 0), "S4E1 upcoming"},
		"empty season with a date":            {join(span(1, 1, 1, 2), span(2, 2, 1, 2), span(3, 3, 1, 2)), trackRow{}, withNext(show("Returning Series", 2, 2, 2, 0), 4, 1, 10), "S4E1 upcoming 2026-09-08"},
		"empty season airing today":           {span(1, 1, 1, 2), trackRow{}, withNext(show("Returning Series", 2, 0), 2, 1, 0), "S2E1 aired"},
		"ended with a trailing empty season":  {span(1, 1, 1, 2), trackRow{}, show("Ended", 2, 0), "out completed"},
		"unaired next episode":                {span(1, 1, 1, 5), trackRow{}, withNext(show("Returning Series", 5), 1, 6, 7), "S1E6 upcoming 2026-09-05"},
		"rollover into an aired season":       {span(1, 1, 1, 8), trackRow{}, running(), "S2E1 aired"},
		"no metadata":                         {marked(1, 3, 5), trackRow{}, nil, "S3E6 unknown"},
		"no metadata is never complete":       {allEnded, trackRow{}, nil, "S2E9 unknown"},
		"no metadata rewatch next season":     {join(span(1, 1, 1, 8), span(2, 2, 1, 8), marked(7, 1, 8)), pos(5, 1, 8, true), nil, "S2E1 unknown rewatch"},
		"unknown status counts as not ending": {span(1, 1, 1, 8), trackRow{}, show("", 8), "S2E1 upcoming"},
	} {
		if got := describe(resolve(tc.marks, tc.row, tc.meta, testToday)); got != tc.want {
			t.Errorf("%s: got %q, want %q", name, got, tc.want)
		}
	}
}

func inProgress(v bool) trackingChange { return trackingChange{InProgress: &v} }

func position(season, episode int) trackingChange {
	return trackingChange{Position: &epKey{season, episode}}
}

func TestDecideRestartsAndRepeats(t *testing.T) {
	meta := show("Ended", 2, 2)
	all := join(span(10, 1, 1, 2), span(10, 2, 1, 2))
	apply := func(marks []mark, row trackRow, m *release.SeriesSummary, n int, c trackingChange, want string) trackRow {
		t.Helper()
		next, changed := decide(marks, row, m, at(n), testToday, c)
		if !changed {
			t.Fatalf("expected a change at %d, row %+v", n, row)
		}
		if got := describe(resolve(marks, next, meta, testToday)); got != want {
			t.Fatalf("at %d: got %q, want %q", n, got, want)
		}
		if _, again := decide(marks, next, m, at(n+1), testToday, c); again {
			t.Fatalf("repeating the request at %d changed the row", n)
		}
		return next
	}

	// Set by hand, watch everything, set again: a rewatch from the start.
	row := apply(nil, trackRow{}, meta, 1, inProgress(true), "S1E1 aired")
	if got := describe(resolve(all, row, meta, testToday)); got != "out completed" {
		t.Fatalf("finished series: %s", got)
	}
	row = apply(all, row, meta, 20, inProgress(true), "S1E1 aired rewatch")
	// Finish that rewatch and start a third time.
	finished := join(all, span(30, 2, 1, 2))
	if got := describe(resolve(finished, row, meta, testToday)); got != "out completed" {
		t.Fatalf("finished rewatch: %s", got)
	}
	apply(finished, row, meta, 40, inProgress(true), "S1E1 aired rewatch")

	// The same when the row came from a position write.
	row = apply(nil, trackRow{}, meta, 1, position(1, 2), "S1E2 aired")
	apply(all, row, meta, 20, inProgress(true), "S1E1 aired rewatch")

	// A cleared complete series.
	row = apply(all, trackRow{}, meta, 20, inProgress(false), "out completed")
	apply(all, row, meta, 30, inProgress(true), "S1E1 aired rewatch")

	// Set without metadata, then again with it.
	next, _ := decide(all, trackRow{}, nil, at(20), testToday, inProgress(true))
	apply(all, next, meta, 30, inProgress(true), "S1E1 aired rewatch")

	// A position write and clearing are idempotent; clearing drops a rewatch.
	row = apply(all, trackRow{}, meta, 20, position(1, 2), "S1E2 aired rewatch")
	row = apply(all, row, meta, 30, inProgress(false), "out completed")
	if row.Position != nil || row.Rewatch {
		t.Fatalf("clearing kept the rewatch: %+v", row)
	}
}

func TestApplySeason(t *testing.T) {
	r := resolved{Current: &epKey{0, 2}, Availability: availabilityUnknown}
	r.applySeason([]release.Episode{{EpisodeNumber: 2, AirDate: "2026-08-01"}}, nil, testToday)
	if r.Availability != availabilityAired {
		t.Fatalf("aired special: %+v", r)
	}
	r = resolved{Current: &epKey{1, 3}, Availability: availabilityUpcoming}
	r.applySeason([]release.Episode{{EpisodeNumber: 3, AirDate: "2026-09-09"}}, nil, testToday)
	if r.AirDate != "2026-09-09" || r.Availability != availabilityUpcoming {
		t.Fatalf("upcoming date: %+v", r)
	}
}

func TestResponseShapes(t *testing.T) {
	item, _ := json.Marshal(ContinueItem{Availability: availabilityAired})
	want := `{"tmdbId":0,"title":"","posterUrl":"","seasonNumber":0,"episodeNumber":0,"updatedAt":"0001-01-01T00:00:00Z","watchedCount":0,"episodeCount":0,"availability":"aired"}`
	if string(item) != want {
		t.Errorf("item = %s", item)
	}
	special, _ := json.Marshal(tracking(resolved{InProgress: true, Current: &epKey{0, 1}}))
	if string(special) != `{"inProgress":true,"completed":false,"rewatch":false,"seasonNumber":0,"episodeNumber":1}` {
		t.Errorf("tracking = %s", special)
	}
}

// A finished rewatch stays finished when a returning series airs new episodes.
func TestFinishedRewatchStaysFinished(t *testing.T) {
	season := span(1, 1, 1, 10)
	row, _ := decide(season, trackRow{}, show("Returning Series", 10), at(2), testToday, position(1, 1))
	marks := join(season, span(3, 1, 1, 10))
	if got := describe(resolve(marks, row, show("Returning Series", 10), testToday)); got != "S2E1 upcoming" {
		t.Fatalf("after the rewatch: %s", got)
	}
	aired := show("Returning Series", 11)
	if got := describe(resolve(marks, row, aired, testToday)); got != "S1E11 aired" {
		t.Fatalf("new episode: %s", got)
	}
	if got := describe(resolve(join(marks, marked(4, 1, 2)), row, aired, testToday)); got != "S1E11 aired" {
		t.Fatalf("old episode marked again: %s", got)
	}
}

// A special as the latest aired episode says nothing about regular seasons.
func TestSpecialAsLastAiredNeverCompletes(t *testing.T) {
	meta := withSpecials(show("Ended", 10, 10), 3)
	meta.Last = &release.SeriesEpisode{Season: 0, Episode: 3}
	r := resolve(marked(1, 1, 1), trackRow{}, meta, testToday)
	if !r.InProgress || r.Completed {
		t.Fatalf("unfinished series left: %s", describe(r))
	}
}

// A batch release: the season dates outrank a summary that lags behind.
func TestApplySeasonAiredRegularEpisode(t *testing.T) {
	meta := withNext(show("Returning Series", 8), 2, 1, 0)
	meta.Seasons = append(meta.Seasons, release.SeriesSeason{SeasonNumber: 2, EpisodeCount: 8})
	r := resolve(join(span(1, 1, 1, 8), marked(2, 2, 1)), trackRow{}, meta, testToday)
	if !r.needsSeason {
		t.Fatalf("no season lookup: %s", describe(r))
	}
	r.applySeason([]release.Episode{{EpisodeNumber: 2, AirDate: testToday.Format(airDateLayout)}}, nil, testToday)
	if got := describe(r); got != "S2E2 aired" {
		t.Fatalf("batch release: %s", got)
	}
}

func TestCompletedHasNoPosition(t *testing.T) {
	got := tracking(resolve(span(1, 1, 1, 8), trackRow{}, show("Ended", 8), testToday))
	if !got.Completed || got.SeasonNumber != nil || got.EpisodeNumber != nil || got.Availability != "" {
		t.Fatalf("completed: %+v", got)
	}
}

func TestContinueOrder(t *testing.T) {
	item := func(id, n int, availability string) ContinueItem {
		return ContinueItem{TMDBID: id, UpdatedAt: at(n), Availability: availability}
	}
	items := []ContinueItem{
		item(1, 9, availabilityUpcoming),
		item(2, 1, availabilityAired),
		item(3, 8, availabilityUpcoming),
		item(4, 3, availabilityAired),
		item(6, 2, availabilityUnknown),
		item(5, 2, availabilityAired),
	}
	sortContinue(items)
	got := []int{}
	for _, i := range items {
		got = append(got, i.TMDBID)
	}
	if want := []int{4, 5, 6, 2, 1, 3}; !slices.Equal(got, want) {
		t.Fatalf("order = %v, want %v", got, want)
	}
}
