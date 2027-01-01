package notifications

import (
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/saved"
)

func TestBuildNotificationInputReleaseWindow(t *testing.T) {
	now := time.Date(2026, time.January, 10, 16, 30, 0, 0, time.UTC)
	for _, mediaType := range []string{"movie", "tv"} {
		for _, tc := range []struct {
			date string
			want bool
		}{
			{"2025-12-26", false},
			{"2025-12-27", true},
			{"2025-12-28", true},
			{"2026-01-10", true},
			{"2026-01-11", false},
		} {
			t.Run(mediaType+"/"+tc.date, func(t *testing.T) {
				item := saved.FollowItem{MediaType: mediaType}
				details := release.Details{ReleaseDate: tc.date}
				if mediaType == "tv" {
					details = release.Details{LastAirDate: tc.date, LastEpisodeSeason: 1, LastEpisodeNumber: 2}
				}
				if _, ok := buildNotificationInput(item, details, details.ReleaseDate, now); ok != tc.want {
					t.Fatalf("buildNotificationInput returned ok = %t, want %t", ok, tc.want)
				}
			})
		}
	}
}

func TestMovieNotificationGoesByThePremiereDate(t *testing.T) {
	now := time.Date(2027, time.January, 14, 9, 0, 0, 0, time.UTC)
	item := saved.FollowItem{MediaType: "movie"}
	for name, tc := range map[string]struct{ general, premiere, date, key string }{
		"same date":             {"2027-01-14", "2027-01-14", "2027-01-14", "movie:2027-01-14"},
		"opens here later":      {"2027-01-13", "2027-01-14", "2027-01-14", "movie:2027-01-13"},
		"not open here yet":     {"2027-01-14", "2027-01-15", "", ""},
		"opens here first":      {"2027-01-15", "2027-01-14", "2027-01-14", "movie:2027-01-15"},
		"no general date":       {"", "2027-01-14", "2027-01-14", "movie:2027-01-14"},
		"long out in the world": {"2026-06-01", "2027-01-14", "2027-01-14", "movie:2026-06-01"},
		"long out here as well": {"2027-01-14", "2026-12-01", "", ""},
		"no date at all":        {"", "", "", ""},
	} {
		input, ok := buildNotificationInput(item, release.Details{ReleaseDate: tc.general}, tc.premiere, now)
		date := ""
		if ok {
			date = input.ReleaseDate.Format(time.DateOnly)
		}
		if ok != (tc.date != "") || date != tc.date || input.EventKey != tc.key {
			t.Errorf("%s: %t %q %q, want %q %q", name, ok, date, input.EventKey, tc.date, tc.key)
		}
	}
}
