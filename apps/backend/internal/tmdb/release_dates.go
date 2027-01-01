package tmdb

import (
	"context"
	"fmt"
	"net/http"
	"time"
)

// TMDB release types that count as a cinema release.
const (
	releaseTheatricalLimited = 2
	releaseTheatrical        = 3
)

// UkrainianReleaseDate is the day a film opens in Ukrainian cinemas: the
// earliest wide release, or the earliest limited one when there is no wide one.
// It is "" when TMDB knows neither.
func (c *Client) UkrainianReleaseDate(ctx context.Context, id int) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/movie/%d/release_dates", c.baseURL, id), nil)
	if err != nil {
		return "", err
	}
	var payload struct {
		Results []struct {
			Country      string `json:"iso_3166_1"`
			ReleaseDates []struct {
				Type int    `json:"type"`
				Date string `json:"release_date"`
			} `json:"release_dates"`
		} `json:"results"`
	}
	if err := c.do(req, &payload); err != nil {
		return "", err
	}
	earliest := map[int]string{}
	for _, country := range payload.Results {
		if country.Country != "UA" {
			continue
		}
		for _, release := range country.ReleaseDates {
			if len(release.Date) < len(time.DateOnly) {
				continue
			}
			date := release.Date[:len(time.DateOnly)]
			if known := earliest[release.Type]; known == "" || date < known {
				earliest[release.Type] = date
			}
		}
	}
	if date := earliest[releaseTheatrical]; date != "" {
		return date, nil
	}
	return earliest[releaseTheatricalLimited], nil
}
