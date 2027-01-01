package notifications

import (
	"context"
	"errors"
	"io"
	"log"
	"slices"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/people"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/saved"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

// twiceDated dates every film by its id: general and Ukrainian.
type twiceDated struct {
	general, local map[int]string
	down           bool
}

func (twiceDated) Name() string { return "fake" }
func (twiceDated) Suggestions(context.Context, string, int) ([]release.Suggestion, error) {
	return nil, nil
}
func (f *twiceDated) Details(_ context.Context, id int, _ string) (release.Details, error) {
	return release.Details{ID: id, Title: "Фільм", MediaType: "movie", ReleaseDate: f.general[id]}, nil
}
func (*twiceDated) Recommendations(context.Context, int, string, int) ([]release.Suggestion, error) {
	return nil, nil
}
func (f *twiceDated) UkrainianReleaseDate(_ context.Context, id int) (string, error) {
	if f.down {
		return "", errors.New("down")
	}
	return f.local[id], nil
}

// Person 7 acts in films 2, 3, 5 and 6; nobody follows film 5 itself.
func (f *twiceDated) Person(context.Context, int) (release.Person, error) {
	var credits []release.PersonCredit
	for _, id := range []int{2, 3, 5, 6} {
		credits = append(credits, release.PersonCredit{TMDBID: id, MediaType: "movie", Title: "Фільм", Role: "actor", ReleaseDate: f.general[id]})
	}
	return release.Person{ID: 7, Credits: credits}, nil
}

func TestJobRemindsOnThePremiereDateOnce(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	var user string
	if err := db.QueryRow(`insert into users(email,password_hash) values('a@example.test','x') returning id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	day := func(offset int) string { return time.Now().UTC().AddDate(0, 0, offset).Format(time.DateOnly) }
	// 1 was announced by the version before, 2 opens here today, 3 tomorrow,
	// 4 has no Ukrainian date, 5 came out in the world long before it opens
	// here today. 6 came out three years ago, past the limit for asking, but is
	// followed itself, so its date is known.
	films := &twiceDated{
		general: map[int]string{1: day(-1), 2: day(-2), 3: day(-1), 4: day(0), 5: day(-400), 6: day(-1100)},
		local:   map[int]string{1: day(0), 2: day(0), 3: day(1), 5: day(0), 6: day(0)},
	}
	savedSvc := saved.NewService(saved.NewStore(db))
	for _, id := range []int{1, 2, 3, 4, 6} {
		if _, err := savedSvc.Upsert(ctx, saved.UpsertInput{UserID: user, TMDBID: id, MediaType: "movie", Title: "Фільм", ListType: "follow", Status: "upcoming"}); err != nil {
			t.Fatal(err)
		}
	}
	events := NewService(NewStore(db))
	if _, err := events.CreateIfMissing(ctx, CreateInput{UserID: user, TMDBID: 1, MediaType: "movie", Title: "Фільм", EventType: "movie_release", EventKey: "movie:" + day(-1)}); err != nil {
		t.Fatal(err)
	}
	peopleSvc := people.NewService(people.NewStore(db))
	if _, err := peopleSvc.Upsert(ctx, people.UpsertInput{UserID: user, PersonID: 7, Role: "actor", Name: "Актор", Subscribed: true}); err != nil {
		t.Fatal(err)
	}
	job := NewReleaseNotifier(release.NewService(nil, films, log.New(io.Discard, "", 0)), savedSvc, events, peopleSvc, log.New(io.Discard, "", 0))
	job.RunOnce(ctx)
	job.RunOnce(ctx)

	items, err := events.List(ctx, user, 10)
	if err != nil {
		t.Fatal(err)
	}
	got := map[int][]string{}
	byPerson := map[int][]string{}
	for _, item := range items {
		date := ""
		if item.ReleaseDate != nil {
			date = item.ReleaseDate.Format(time.DateOnly)
		}
		if item.EventType == "person_release" {
			byPerson[item.TMDBID] = append(byPerson[item.TMDBID], date)
			continue
		}
		got[item.TMDBID] = append(got[item.TMDBID], date)
	}
	today := []string{day(0)}
	if len(byPerson) != 3 || !slices.Equal(byPerson[2], today) || !slices.Equal(byPerson[5], today) || !slices.Equal(byPerson[6], today) {
		t.Errorf("notifications by person: %v", byPerson)
	}
	if len(got[1]) != 1 || len(got[2]) != 1 || got[2][0] != day(0) || len(got[3]) != 0 || len(got[4]) != 1 || got[4][0] != day(0) {
		t.Fatalf("notifications by film: %v", got)
	}
}
