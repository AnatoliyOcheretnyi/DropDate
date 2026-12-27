package friends

import (
	"context"
	"errors"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

// Why the friendship writes are 'once': the second run answers with an error.
func TestRepeatFriendshipWritesFail(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := NewService(NewStore(db))
	var a, b string
	if err := db.QueryRow(`insert into users(email,password_hash) values('a@example.test','x') returning id`).Scan(&a); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`insert into users(email,password_hash) values('b@example.test','x') returning id`).Scan(&b); err != nil {
		t.Fatal(err)
	}

	request, err := s.SendRequest(ctx, a, b)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SendRequest(ctx, a, b); !errors.Is(err, ErrRequestPending) {
		t.Fatalf("second request: %v", err)
	}
	if _, err := s.Respond(ctx, b, request.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Respond(ctx, b, request.ID, true); !errors.Is(err, ErrForbidden) {
		t.Fatalf("second response: %v", err)
	}
	if err := s.Remove(ctx, a, request.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.Remove(ctx, a, request.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second removal: %v", err)
	}
}
