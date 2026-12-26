package social

import (
	"context"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

func TestActivityNamesAFormerFriendWithoutTheEmail(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	newUser := func(email string) (id string) {
		t.Helper()
		if err := db.QueryRow(`insert into users(email,password_hash) values($1,'x') returning id`, email).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	reader, sender := newUser("reader@example.test"), newUser("sender@example.test")
	if _, err := db.Exec(`insert into friendships(requester_id,addressee_id,status,responded_at) values($1,$2,'accepted',now())`, sender, reader); err != nil {
		t.Fatal(err)
	}
	s := NewService(db)
	if _, err := s.Recommend(ctx, sender, reader, 1, "movie", "Film", "", ""); err != nil {
		t.Fatal(err)
	}
	recommender := func() string {
		t.Helper()
		items, err := s.Activity(ctx, reader, 50)
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range items {
			if item.Type == "recommendation" {
				return item.ActorName
			}
		}
		t.Fatalf("no recommendation in %+v", items)
		return ""
	}

	if got := recommender(); got != "sender@example.test" {
		t.Fatalf("accepted friend is named %q", got)
	}
	if _, err := db.Exec(`delete from friendships`); err != nil {
		t.Fatal(err)
	}
	if got := recommender(); got != "Користувач" {
		t.Fatalf("former friend is named %q", got)
	}
}
