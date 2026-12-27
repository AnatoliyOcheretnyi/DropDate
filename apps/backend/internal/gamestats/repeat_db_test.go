package gamestats

import (
	"context"
	"database/sql"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

// repeatFriends returns the database and two accepted friends.
func repeatFriends(t *testing.T) (*sql.DB, string, string) {
	t.Helper()
	db := testdb.Open(t)
	var a, b string
	for _, u := range []struct {
		email string
		id    *string
	}{{"a@example.test", &a}, {"b@example.test", &b}} {
		if err := db.QueryRow(`insert into users(email,password_hash) values($1,'x') returning id`, u.email).Scan(u.id); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`insert into friendships(requester_id,addressee_id,status,responded_at) values($1,$2,'accepted',now())`, a, b); err != nil {
		t.Fatal(err)
	}
	return db, a, b
}

func TestRepeatChallengeScore(t *testing.T) {
	db, a, b := repeatFriends(t)
	ctx := context.Background()
	s := NewService(db)
	c, err := s.CreateChallenge(ctx, a, b, "quiz", 1)
	if err != nil {
		t.Fatal(err)
	}
	// Everything but completed_at, plus whether the duel is finished.
	state := func() (out string) {
		t.Helper()
		if err := db.QueryRow(`select string_agg((to_jsonb(c) - 'completed_at')::text || (completed_at is not null)::text, E'\n' order by c.id) from game_challenges c`).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	twice := func(name, user string, score int) {
		t.Helper()
		run := func() string {
			t.Helper()
			if err := s.Submit(ctx, user, c.ID, score); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			return state()
		}
		if once, again := run(), run(); once != again {
			t.Fatalf("%s: rows changed:\n%s\n---\n%s", name, once, again)
		}
	}
	twice("first player", a, 3)
	twice("second player finishes", b, 5)
	twice("finished duel, first player again", a, 3)
}

// Why a result and a new challenge are 'once': each run adds a row.
func TestRepeatCreatesSecondResultAndChallenge(t *testing.T) {
	db, a, b := repeatFriends(t)
	ctx := context.Background()
	s := NewService(db)
	for range 2 {
		if err := s.Record(ctx, a, "quiz", 3, 1, false); err != nil {
			t.Fatal(err)
		}
		if _, err := s.CreateChallenge(ctx, a, b, "quiz", 1); err != nil {
			t.Fatal(err)
		}
	}
	var results, challenges int
	if err := db.QueryRow(`select (select count(*) from game_results), (select count(*) from game_challenges)`).Scan(&results, &challenges); err != nil {
		t.Fatal(err)
	}
	if results != 2 || challenges != 2 {
		t.Fatalf("results %d, challenges %d", results, challenges)
	}
}
