package release

import (
	"context"
	"errors"
	"testing"
	"time"
)

// undatedProvider knows the title by id but has no date for it, while a search
// by name would find another title that has one.
type undatedProvider struct{}

func (undatedProvider) Name() string { return "tmdb" }

func (undatedProvider) NextRelease(context.Context, string) (Info, error) {
	return Info{Title: "Another title", NextRelease: time.Date(2027, 3, 10, 0, 0, 0, 0, time.UTC)}, nil
}

func (undatedProvider) LookupByID(context.Context, int, string) (Info, error) {
	return Info{}, ErrNotFound
}

func TestIDOnlyLookupNeverBorrowsAnotherTitlesDate(t *testing.T) {
	service := NewService([]ReleaseProvider{undatedProvider{}}, nil, nil)

	for _, mediaType := range []string{"movie", "tv", ""} {
		// The title page still falls back to the name, and saving there depends
		// on it. Its cached answer must not reach an id-only lookup.
		info, err := service.NextRelease(context.Background(), "X106", &LookupHint{TMDBID: 106, MediaType: mediaType})
		if err != nil || info.Title != "Another title" {
			t.Errorf("mediaType %q, with fallback: got %+v, err %v", mediaType, info, err)
		}
		info, err = service.NextRelease(context.Background(), "X106", &LookupHint{TMDBID: 106, MediaType: mediaType, IDOnly: true})
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("mediaType %q, id only: got %+v, err %v; want ErrNotFound", mediaType, info, err)
		}
	}
}
