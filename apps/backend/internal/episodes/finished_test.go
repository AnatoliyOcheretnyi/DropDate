package episodes

import (
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

func TestFinishedAfter(t *testing.T) {
	cutoff := at(100)
	just := func(d time.Duration, episode int) []mark { return []mark{{epKey{1, episode}, cutoff.Add(d)}} }
	old := span(1, 1, 1, 2)
	for name, tc := range map[string]struct {
		marks []mark
		kept  map[string]bool
		meta  *release.SeriesSummary
		want  bool
	}{
		"all old":                {old, nil, show("Ended", 2), false},
		"undated":                {[]mark{{epKey{1, 1}, time.Unix(0, 0)}, {epKey{1, 2}, time.Unix(0, 0)}}, nil, show("Ended", 2), false},
		"just before the cutoff": {join(old, just(-time.Microsecond, 2)), nil, show("Ended", 2), false},
		"at the cutoff":          {join(old, just(0, 2)), nil, show("Ended", 2), true},
		"after the cutoff":       {join(old, just(time.Hour, 1)), nil, show("Canceled", 2), true},
		"marked again":           {join(old, just(time.Hour, 2)), map[string]bool{"1:2": true}, show("Ended", 2), false},
		"another episode kept":   {join(old, just(time.Hour, 2)), map[string]bool{"1:1": true}, show("Ended", 2), true},
		"only a special is new":  {join(old, []mark{{epKey{0, 1}, cutoff}}), nil, withSpecials(show("Ended", 2), 1), false},
		"only an unaired is new": {join(old, just(0, 3)), nil, func() *release.SeriesSummary {
			m := show("Ended", 3)
			m.Last.Episode = 2
			return m
		}(), false},
		"no metadata": {join(old, just(0, 2)), nil, nil, false},
	} {
		if got := newCatalog(tc.meta, testToday).finishedAfter(readHistory(tc.marks), tc.kept, cutoff); got != tc.want {
			t.Errorf("%s: got %v", name, got)
		}
	}
}

func TestFinishedSortsLast(t *testing.T) {
	items := []ContinueItem{
		{TMDBID: 1, UpdatedAt: at(9), Finished: true},
		{TMDBID: 2, UpdatedAt: at(1), Availability: availabilityUpcoming},
		{TMDBID: 3, UpdatedAt: at(10), Finished: true},
		{TMDBID: 4, UpdatedAt: at(0), Availability: availabilityAired},
	}
	sortContinue(items)
	for i, want := range []int{4, 2, 3, 1} {
		if items[i].TMDBID != want {
			t.Fatalf("order: %+v", items)
		}
	}
}

func TestReleaseCutoff(t *testing.T) {
	if want := time.Date(2026, 12, 25, 6, 0, 0, 0, time.UTC); !NewService(nil, nil).cutoff.Equal(want) {
		t.Fatalf("cutoff = %s", NewService(nil, nil).cutoff)
	}
}
