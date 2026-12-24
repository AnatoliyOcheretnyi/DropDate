package tmdb

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
)

// SeriesSummary is the light series metadata the continue-watching rail needs.
type SeriesSummary struct {
	Title     string
	PosterURL string
	Status    string
	// Seasons includes season 0 and seasons with no episodes yet.
	Seasons []SeriesSeason
	Last    *SeriesEpisode
	Next    *SeriesEpisode
}

type SeriesSeason struct {
	SeasonNumber int `json:"season_number"`
	EpisodeCount int `json:"episode_count"`
}

type SeriesEpisode struct {
	SeasonNumber  int    `json:"season_number"`
	EpisodeNumber int    `json:"episode_number"`
	AirDate       string `json:"air_date"`
}

// SeriesSummary reads GET /tv/{id}. It deliberately uses doRaw: do() may ask
// Gemini to translate titles, which must not be triggered by slider loads.
func (c *Client) SeriesSummary(ctx context.Context, id int) (SeriesSummary, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/tv/%d", c.baseURL, id), nil)
	if err != nil {
		return SeriesSummary{}, err
	}
	q := req.URL.Query()
	q.Set("language", "uk-UA")
	q.Set("append_to_response", "translations")
	req.URL.RawQuery = q.Encode()

	var payload struct {
		Name             string         `json:"name"`
		OriginalName     string         `json:"original_name"`
		OriginalLanguage string         `json:"original_language"`
		PosterPath       string         `json:"poster_path"`
		Status           string         `json:"status"`
		Seasons          []SeriesSeason `json:"seasons"`
		Last             *SeriesEpisode `json:"last_episode_to_air"`
		Next             *SeriesEpisode `json:"next_episode_to_air"`
		Translations     struct {
			Translations []struct {
				Language string `json:"iso_639_1"`
				Data     struct {
					Name string `json:"name"`
				} `json:"data"`
			} `json:"translations"`
		} `json:"translations"`
	}
	if err := c.doRaw(req, &payload); err != nil {
		return SeriesSummary{}, err
	}

	// The last aired episode may be a special, which says nothing about where the
	// regular seasons stand: find that from their air dates instead.
	if payload.Last != nil && payload.Last.SeasonNumber == 0 {
		if payload.Last, err = c.lastRegularAired(ctx, id, payload.Seasons); err != nil {
			return SeriesSummary{}, err
		}
	}

	translated := map[string]string{}
	for _, item := range payload.Translations.Translations {
		if name := strings.TrimSpace(item.Data.Name); name != "" {
			translated[item.Language] = name
		}
	}
	// The uk-UA name counts only when it is not the original-language fallback.
	localized := ""
	if payload.Name != payload.OriginalName || payload.OriginalLanguage == "uk" {
		localized = payload.Name
	}
	title := ""
	for _, candidate := range []string{translated["uk"], localized, translated["en"], payload.Name} {
		if title = strings.TrimSpace(candidate); title != "" {
			break
		}
	}
	poster := ""
	if payload.PosterPath != "" {
		poster = buildPosterURL(payload.PosterPath)
	}
	return SeriesSummary{
		Title:     title,
		PosterURL: poster,
		Status:    payload.Status,
		Seasons:   payload.Seasons,
		Last:      payload.Last,
		Next:      payload.Next,
	}, nil
}

// lastRegularAired looks at the newest regular seasons for the latest episode
// dated today or earlier, nil when none has one.
func (c *Client) lastRegularAired(ctx context.Context, id int, seasons []SeriesSeason) (*SeriesEpisode, error) {
	var numbers []int
	for _, s := range seasons {
		if s.SeasonNumber > 0 && s.EpisodeCount > 0 {
			numbers = append(numbers, s.SeasonNumber)
		}
	}
	slices.Sort(numbers)
	slices.Reverse(numbers)
	today := time.Now().UTC().Format(time.DateOnly)
	// Only an announced season can be wholly unaired, so a few requests suffice.
	for _, number := range numbers[:min(len(numbers), 3)] {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf("%s/tv/%d/season/%d", c.baseURL, id, number), nil)
		if err != nil {
			return nil, err
		}
		var payload struct {
			Episodes []SeriesEpisode `json:"episodes"`
		}
		if err := c.doRaw(req, &payload); err != nil {
			return nil, err
		}
		var last *SeriesEpisode
		for _, e := range payload.Episodes {
			if e.AirDate != "" && e.AirDate <= today && (last == nil || e.EpisodeNumber > last.EpisodeNumber) {
				last = &SeriesEpisode{SeasonNumber: number, EpisodeNumber: e.EpisodeNumber, AirDate: e.AirDate}
			}
		}
		if last != nil {
			return last, nil
		}
	}
	return nil, nil
}
