package people

import (
	"context"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

func TestRepeatFollowWrites(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := NewService(NewStore(db))
	var u string
	if err := db.QueryRow(`insert into users(email,password_hash) values('a@example.test','x') returning id`).Scan(&u); err != nil {
		t.Fatal(err)
	}
	twice := func(name string, write func() error) {
		t.Helper()
		run := func() (out string) {
			t.Helper()
			if err := write(); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			if err := db.QueryRow(`select coalesce(string_agg(j, E'\n' order by j), '') from (select (to_jsonb(p) - 'updated_at')::text j from person_follows p) x`).Scan(&out); err != nil {
				t.Fatal(err)
			}
			return out
		}
		if once, again := run(), run(); once != again {
			t.Fatalf("%s: rows changed:\n%s\n---\n%s", name, once, again)
		}
	}
	follow := func(role string, subscribed bool) func() error {
		return func() error {
			_, err := s.Upsert(ctx, UpsertInput{UserID: u, PersonID: 7, Role: role, Name: "Name", Liked: true, Subscribed: subscribed})
			return err
		}
	}
	twice("follow actor", follow("actor", false))
	twice("subscribe", follow("actor", true))
	twice("follow director", follow("director", true))
	twice("delete one role", func() error { return s.Remove(ctx, u, 7, "actor") })
	twice("delete all roles", func() error { return s.Remove(ctx, u, 7, "") })
}
