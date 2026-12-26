package saved

import (
	"context"
	"strings"
	"time"
)

type Service struct {
	store *Store
}

func NewService(store *Store) *Service {
	return &Service{store: store}
}

func (s *Service) List(ctx context.Context, userID string, listType string) ([]Title, error) {
	return s.store.ListByUser(ctx, userID, listType)
}

func (s *Service) ListFollowSubscriptions(ctx context.Context) ([]FollowItem, error) {
	return s.store.ListFollowSubscriptions(ctx)
}

// SeedRows returns every saved row for a user without grouping, so callers can
// derive recommendation seeds and exclusions from per-list signals.
func (s *Service) SeedRows(ctx context.Context, userID string) ([]Title, error) {
	return s.store.ListAllRows(ctx, userID)
}

func (s *Service) Upsert(ctx context.Context, input UpsertInput) (Title, error) {
	// Carry the rating, the last watch and the watch count over so moving a title
	// between lists keeps them instead of resetting them. Captured before any status-list
	// cleanup deletes the previous row.
	if input.UserRating == nil || input.LastWatched == nil || input.WatchCount == nil {
		if rating, lastWatched, watchCount, err := s.store.TitleStats(ctx, input.UserID, input.TMDBID, input.MediaType); err == nil {
			if input.UserRating == nil {
				input.UserRating = rating
			}
			if input.LastWatched == nil {
				input.LastWatched = lastWatched
			}
			if input.WatchCount == nil {
				input.WatchCount = watchCount
			}
		}
	}
	if isStatusListType(input.ListType) {
		// The cleanup may delete the only row that has the date.
		if input.NextRelease == nil {
			s.carryDate(ctx, &input)
		}
		return s.store.ReplaceStatus(ctx, input)
	}
	return s.store.Upsert(ctx, input)
}

// carryDate copies the date the title already has into a save that brings none.
func (s *Service) carryDate(ctx context.Context, input *UpsertInput) {
	items, err := s.store.ListByUser(ctx, input.UserID, "")
	if err != nil {
		return
	}
	mediaType := strings.ToLower(strings.TrimSpace(input.MediaType))
	for _, item := range items {
		if item.TMDBID == input.TMDBID && item.MediaType == mediaType && item.NextRelease != nil {
			input.NextRelease = item.NextRelease
			if ReleaseAhead(*item.NextRelease, time.Now()) {
				input.Status = "upcoming"
			}
			return
		}
	}
}

// ReleaseAhead reports whether a release date is today (UTC) or later, so the
// title must not be called released yet.
func ReleaseAhead(date, now time.Time) bool {
	return !date.Before(now.UTC().Truncate(24 * time.Hour))
}

func (s *Service) Remove(ctx context.Context, userID string, tmdbID int, mediaType string, listType string) error {
	return s.store.Delete(ctx, userID, tmdbID, mediaType, listType)
}

func (s *Service) UpdateStats(
	ctx context.Context,
	userID string,
	tmdbID int,
	mediaType string,
	listType string,
	userRating *int,
	watchCount *int,
	lastWatched *time.Time,
) error {
	return s.store.UpdateStats(ctx, userID, tmdbID, mediaType, listType, userRating, watchCount, lastWatched)
}

func isStatusListType(listType string) bool {
	switch normalizeListType(listType) {
	case "favorite", "liked", "watched", "disliked":
		return true
	default:
		return false
	}
}
