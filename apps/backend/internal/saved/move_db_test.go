package saved

import (
	"context"
	"slices"
	"testing"
	"time"
)

func TestFailedMoveKeepsTheOldStatus(t *testing.T) {
	db := testDatabase(t)
	ctx := context.Background()
	service := NewService(NewStore(db))
	var userID string
	if err := db.QueryRow(`insert into users (email, password_hash) values ('move@example.com', 'x') returning id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	move := func(listType string) error {
		_, err := service.Upsert(ctx, UpsertInput{UserID: userID, TMDBID: 101, MediaType: "movie", ListType: listType, Title: "Film"})
		return err
	}
	lists := func() (result []string) {
		rows, err := service.SeedRows(ctx, userID)
		if err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			result = append(result, row.ListTypes...)
		}
		return result
	}
	if err := move("watched"); err != nil {
		t.Fatal(err)
	}
	// The insert of the new status fails after the cleanup of the old one.
	if _, err := db.Exec(`
		create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$;
		create trigger refuse before insert on saved_titles for each row when (new.list_type = 'favorite') execute function refuse();
	`); err != nil {
		t.Fatal(err)
	}
	if err := move("favorite"); err == nil {
		t.Fatal("the move must fail")
	}
	if got := lists(); !slices.Equal(got, []string{"watched"}) {
		t.Fatalf("after a failed move: %v", got)
	}
	if err := move("liked"); err != nil {
		t.Fatal(err)
	}
	if got := lists(); !slices.Equal(got, []string{"liked"}) {
		t.Fatalf("after a move: %v", got)
	}
}

func TestMoveKeepsTheWatchCount(t *testing.T) {
	db := testDatabase(t)
	ctx := context.Background()
	service := NewService(NewStore(db))
	var userID string
	if err := db.QueryRow(`insert into users (email, password_hash) values ('count@example.com', 'x') returning id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	save := func(tmdbID int, listType string, count *int) int {
		t.Helper()
		item, err := service.Upsert(ctx, UpsertInput{UserID: userID, TMDBID: tmdbID, MediaType: "movie", ListType: listType, Title: "Film", WatchCount: count})
		if err != nil {
			t.Fatal(err)
		}
		return item.WatchCount
	}
	five, two := 5, 2
	save(101, "watched", nil)
	if err := service.UpdateStats(ctx, userID, 101, "movie", "watched", nil, &five, nil); err != nil {
		t.Fatal(err)
	}
	if got := save(101, "liked", nil); got != 5 {
		t.Fatalf("watch count after a move between verdicts: %d, want 5", got)
	}
	if got := save(101, "watchlist", nil); got != 5 {
		t.Fatalf("watch count on the watchlist: %d, want 5", got)
	}
	if got := save(101, "favorite", &two); got != 2 {
		t.Fatalf("a count that was sent must win: %d, want 2", got)
	}
	// The target list exists already and does not know the count.
	save(103, "watchlist", nil)
	save(103, "watched", &five)
	if got := save(103, "watchlist", nil); got != 5 {
		t.Fatalf("watch count on a list that was there: %d, want 5", got)
	}
	// A count set back to zero stays zero, whatever another list remembers.
	zero := 0
	if err := service.UpdateStats(ctx, userID, 103, "movie", "watched", nil, &zero, nil); err != nil {
		t.Fatal(err)
	}
	if got := save(103, "liked", nil); got != 0 {
		t.Fatalf("watch count after a reset: %d, want 0", got)
	}
	if got := save(102, "liked", nil); got != 0 {
		t.Fatalf("another title: %d, want 0", got)
	}
}

func TestMoveWaitsForACountBeingSaved(t *testing.T) {
	db := testDatabase(t)
	ctx := context.Background()
	service := NewService(NewStore(db))
	var userID string
	if err := db.QueryRow(`insert into users (email, password_hash) values ('late@example.com', 'x') returning id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	input := UpsertInput{UserID: userID, TMDBID: 101, MediaType: "movie", ListType: "watched", Title: "Film"}
	if _, err := service.Upsert(ctx, input); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`update saved_titles set watch_count = 6, user_rating = 9 where user_id = $1`, userID); err != nil {
		t.Fatal(err)
	}
	type result struct {
		item Title
		err  error
	}
	moved := make(chan result, 1)
	go func() {
		input.ListType = "liked"
		item, err := service.Upsert(ctx, input)
		moved <- result{item, err}
	}()
	select {
	case <-moved:
		t.Fatal("the move did not wait for the change under way")
	case <-time.After(300 * time.Millisecond):
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	got := <-moved
	if got.err != nil {
		t.Fatal(got.err)
	}
	if got.item.WatchCount != 6 || got.item.UserRating == nil || *got.item.UserRating != 9 {
		t.Fatalf("after the move: count %d, rating %v", got.item.WatchCount, got.item.UserRating)
	}
}

func TestParallelMovesLeaveOneStatus(t *testing.T) {
	db := testDatabase(t)
	ctx := context.Background()
	service := NewService(NewStore(db))
	var userID string
	if err := db.QueryRow(`insert into users (email, password_hash) values ('race@example.com', 'x') returning id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	// The slow insert keeps both transactions open past each other's cleanup.
	if _, err := db.Exec(`
		create function linger() returns trigger language plpgsql as $$ begin perform pg_sleep(0.3); return new; end $$;
		create trigger linger before insert on saved_titles for each row execute function linger();
	`); err != nil {
		t.Fatal(err)
	}
	errs := make(chan error, 2)
	for _, listType := range []string{"watched", "favorite"} {
		go func() {
			_, err := service.Upsert(ctx, UpsertInput{UserID: userID, TMDBID: 101, MediaType: "movie", ListType: listType, Title: "Film"})
			errs <- err
		}()
	}
	for range 2 {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := db.QueryRow(`select count(*) from saved_titles where user_id = $1`, userID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("statuses after parallel moves: %d", count)
	}
}
