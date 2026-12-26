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
				if _, ok := buildNotificationInput(item, details, now); ok != tc.want {
					t.Fatalf("buildNotificationInput returned ok = %t, want %t", ok, tc.want)
				}
			})
		}
	}
}
