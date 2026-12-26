package saved

import (
	"context"
	"slices"
	"testing"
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
