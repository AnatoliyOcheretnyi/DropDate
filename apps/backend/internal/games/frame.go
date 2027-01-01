package games

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// frameMaxSteps bounds how many entries are tried when the day's film has
// unusable data, so one request cannot walk the whole list.
const frameMaxSteps = 5

// Frame returns the film of the UTC day of now: the same one for every player.
// A failed lookup is returned as an error and never replaced by another film,
// because players would then get different films on the same day.
func (s *Service) Frame(ctx context.Context, now time.Time) (Questions, error) {
	now = now.UTC()
	result := Questions{
		Items: []Question{},
		Meta:  Meta{Mode: ModeFrame, GeneratedAt: now, Day: now.Format(time.DateOnly)},
	}
	if s.catalog == nil {
		return result, nil
	}

	dayNumber := int(now.Unix() / int64(24*time.Hour/time.Second))
	// A replacement comes from far along the list: the next entry is the film of
	// the next day, and the same answer would be served twice in a row.
	stride := len(frameFilms) / frameMaxSteps
	for step := range frameMaxSteps {
		film := frameFilms[(dayNumber+step*stride)%len(frameFilms)]
		details, err := s.catalog.Details(ctx, film.id, "movie")
		if err != nil {
			return Questions{}, fmt.Errorf("frame film %d: %w", film.id, err)
		}
		card, ok := frameCard(film, details)
		if !ok {
			s.logf("games frame film %d skipped: unusable data", film.id)
			continue
		}
		result.Items = []Question{{
			ID:       "q_01",
			Mode:     ModeFrame,
			Prompt:   prompts[ModeFrame],
			Card:     &card,
			AnswerID: card.TMDBID,
		}}
		result.Meta.Count = 1
		break
	}
	return result, nil
}

// frameCard builds the card of a list entry. ok=false means the details cannot
// carry a round: a field the hints need is missing or the year is not the
// expected one.
func frameCard(film frameFilm, details release.Details) (TitleCard, bool) {
	released, err := time.Parse(time.DateOnly, details.ReleaseDate)
	if err != nil || released.Year() != film.year {
		return TitleCard{}, false
	}
	genres := slices.DeleteFunc(slices.Clone(details.Genres), func(genre string) bool {
		return strings.TrimSpace(genre) == ""
	})
	if strings.TrimSpace(details.Title) == "" || details.BackdropURL == "" || len(genres) == 0 {
		return TitleCard{}, false
	}
	return TitleCard{
		TMDBID:      film.id,
		MediaType:   "movie",
		Title:       details.Title,
		Year:        released.Format("2006"),
		PosterURL:   details.PosterURL,
		BackdropURL: details.BackdropURL,
		ReleaseDate: details.ReleaseDate,
		Rating:      details.VoteAverage,
		Genres:      genres,
	}, true
}
