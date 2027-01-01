package notifications

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/people"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/saved"
)

type ReleaseNotifier struct {
	releases *release.Service
	saved    *saved.Service
	events   *Service
	people   *people.Service
	logger   *log.Logger
}

func NewReleaseNotifier(
	releases *release.Service,
	savedSvc *saved.Service,
	events *Service,
	peopleSvc *people.Service,
	logger *log.Logger,
) *ReleaseNotifier {
	if logger == nil {
		logger = log.Default()
	}
	return &ReleaseNotifier{
		releases: releases,
		saved:    savedSvc,
		events:   events,
		people:   peopleSvc,
		logger:   logger,
	}
}

func (n *ReleaseNotifier) Run(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		return
	}
	n.logger.Printf("notifications job start (interval=%s)", interval)
	n.runOnce(ctx)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ticker.C:
			n.logger.Printf("notifications job tick")
			n.runOnce(ctx)
		case <-ctx.Done():
			n.logger.Printf("notifications job stopped: %v", ctx.Err())
			return
		}
	}
}

func (n *ReleaseNotifier) RunOnce(ctx context.Context) {
	n.logger.Printf("notifications job manual trigger")
	n.runOnce(ctx)
}

func (n *ReleaseNotifier) runOnce(ctx context.Context) {
	if n.releases == nil || n.events == nil {
		n.logger.Printf("notifications job skipped: missing dependencies")
		return
	}

	items := []saved.FollowItem{}
	var err error
	if n.saved != nil {
		items, err = n.saved.ListFollowSubscriptions(ctx)
	}
	if err != nil {
		n.logger.Printf("notifications: follow list failed: %v", err)
		return
	}

	now := time.Now().UTC()
	cache := make(map[string]release.Details)
	// The day each followed film opens, asked once per run.
	premieres := make(map[string]string)
	for _, item := range items {
		key := fmt.Sprintf("%d:%s", item.TMDBID, item.MediaType)
		details, ok := cache[key]
		if !ok {
			details, err = n.releases.Details(ctx, item.TMDBID, item.MediaType)
			if err != nil {
				continue
			}
			cache[key] = details
			premieres[key] = n.releases.InCinemas(ctx, details).ReleaseDate
		}

		input, ok := buildNotificationInput(item, details, premieres[key], now)
		if !ok {
			continue
		}
		if _, err := n.events.CreateIfMissing(ctx, input); err != nil {
			n.logger.Printf("notifications: insert failed for %s: %v", key, err)
		}
	}
	n.runPeople(ctx, now, premieres)
	n.logger.Printf("notifications job finished: checked=%d", len(items))
}

// A followed person's film is asked about when its general date is this close:
// a filmography is too long to ask about whole. A date the run already knows is
// used whatever the film's age.
const (
	personFilmYearsBack  = 2
	personFilmYearsAhead = 1
)

func (n *ReleaseNotifier) runPeople(ctx context.Context, now time.Time, premieres map[string]string) {
	if n.people == nil {
		return
	}
	follows, err := n.people.Subscriptions(ctx)
	if err != nil {
		n.logger.Printf("notifications: people subscriptions failed: %v", err)
		return
	}
	profiles := make(map[int]release.Person)
	for _, follow := range follows {
		person, ok := profiles[follow.PersonID]
		if !ok {
			person, err = n.releases.Person(ctx, follow.PersonID)
			if err != nil {
				continue
			}
			profiles[follow.PersonID] = person
		}
		for _, credit := range person.Credits {
			if credit.Role != follow.Role || credit.ReleaseDate == "" {
				continue
			}
			general, err := time.Parse(time.DateOnly, credit.ReleaseDate)
			if err != nil {
				continue
			}
			releaseDate := general
			if credit.MediaType == "movie" {
				key := fmt.Sprintf("%d:%s", credit.TMDBID, credit.MediaType)
				premiere, ok := premieres[key]
				if !ok {
					if general.Before(now.AddDate(-personFilmYearsBack, 0, 0)) || general.After(now.AddDate(personFilmYearsAhead, 0, 0)) {
						continue
					}
					premiere = n.releases.InCinemas(ctx, release.Details{
						ID: credit.TMDBID, MediaType: credit.MediaType, ReleaseDate: credit.ReleaseDate,
					}).ReleaseDate
					premieres[key] = premiere
				}
				if releaseDate, err = time.Parse(time.DateOnly, premiere); err != nil {
					continue
				}
			}
			if releaseDate.After(now) || releaseDate.Before(now.AddDate(0, 0, -7)) {
				continue
			}
			_, err = n.events.CreateIfMissing(ctx, CreateInput{
				UserID: follow.UserID, TMDBID: credit.TMDBID, MediaType: credit.MediaType,
				Title: credit.Title, EventType: "person_release",
				// By the general date, for the same reason as movieEventKey.
				EventKey:    fmt.Sprintf("person:%d:%s:%s", follow.PersonID, follow.Role, general.Format(time.DateOnly)),
				ReleaseDate: &releaseDate, PosterURL: credit.PosterURL,
			})
			if err != nil {
				n.logger.Printf("notifications: person release insert failed: %v", err)
			}
		}
	}
}

func buildNotificationInput(
	item saved.FollowItem,
	details release.Details,
	premiere string,
	now time.Time,
) (CreateInput, bool) {
	title := details.Title
	if title == "" {
		title = item.Title
	}
	poster := details.PosterURL
	if poster == "" {
		poster = item.PosterURL
	}
	backdrop := details.BackdropURL
	if backdrop == "" {
		backdrop = item.BackdropURL
	}

	date := details.LastAirDate
	if item.MediaType == "movie" {
		date = premiere
	}
	releaseDate, err := time.Parse(time.DateOnly, date)
	today := now.UTC().Truncate(24 * time.Hour)
	if err != nil || releaseDate.After(today) || releaseDate.Before(today.AddDate(0, 0, -14)) {
		return CreateInput{}, false
	}

	if item.MediaType == "movie" {
		return CreateInput{
			UserID:      item.UserID,
			TMDBID:      item.TMDBID,
			MediaType:   item.MediaType,
			Title:       title,
			EventType:   "movie_release",
			EventKey:    movieEventKey(details.ReleaseDate, releaseDate),
			ReleaseDate: &releaseDate,
			PosterURL:   poster,
			BackdropURL: backdrop,
		}, true
	}

	var eventKey string
	if details.LastEpisodeSeason > 0 && details.LastEpisodeNumber > 0 {
		eventKey = fmt.Sprintf("tv:s%02de%02d", details.LastEpisodeSeason, details.LastEpisodeNumber)
	} else if details.LastEpisode != "" {
		eventKey = fmt.Sprintf("tv:%s:%s", releaseDate.Format("2006-01-02"), details.LastEpisode)
	} else {
		eventKey = fmt.Sprintf("tv:%s", releaseDate.Format("2006-01-02"))
	}

	season := details.LastEpisodeSeason
	episode := details.LastEpisodeNumber
	var seasonPtr *int
	var episodePtr *int
	if season > 0 {
		seasonPtr = &season
	}
	if episode > 0 {
		episodePtr = &episode
	}

	return CreateInput{
		UserID:        item.UserID,
		TMDBID:        item.TMDBID,
		MediaType:     item.MediaType,
		Title:         title,
		EventType:     "episode_release",
		EventKey:      eventKey,
		SeasonNumber:  seasonPtr,
		EpisodeNumber: episodePtr,
		EpisodeName:   details.LastEpisode,
		ReleaseDate:   &releaseDate,
		PosterURL:     poster,
		BackdropURL:   backdrop,
	}, true
}

// movieEventKey names the event by the general date, as the notifications that
// are already stored do: by the premiere date a film announced before would be
// announced again.
func movieEventKey(general string, premiere time.Time) string {
	if _, err := time.Parse(time.DateOnly, general); err != nil {
		general = premiere.Format(time.DateOnly)
	}
	return "movie:" + general
}
