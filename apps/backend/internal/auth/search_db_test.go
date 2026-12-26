package auth

import (
	"context"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

func TestSearchUsersByExactEmailWithLikeCharacters(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	for _, email := range []string{"u_nder@example.test", "uxnder@example.test", "per%cent@example.test"} {
		if _, err := db.Exec(`insert into users(email,password_hash) values($1,'x')`, email); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`update users set username='a_b' where email='uxnder@example.test'`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`insert into users(email,password_hash,username) values('other@example.test','x','axb')`); err != nil {
		t.Fatal(err)
	}
	s := NewService(db, Config{})

	for query, want := range map[string]string{
		"u_nder@example.test":   "u_nder@example.test",
		"U_NDER@example.test":   "u_nder@example.test",
		"per%cent@example.test": "per%cent@example.test",
		// "_" and "%" stay literal for usernames, and e-mails match only in full.
		"a_b":                 "uxnder@example.test",
		"u_nder@":             "",
		"%@example.test":      "",
		"u%r@example.test":    "",
		"_xnder@example.test": "",
	} {
		users, err := s.SearchUsers(ctx, "00000000-0000-0000-0000-000000000000", query, 8)
		if err != nil {
			t.Fatal(err)
		}
		got := ""
		if len(users) > 1 {
			t.Errorf("%q found %d users", query, len(users))
		}
		if len(users) == 1 {
			got = users[0].Email
		}
		if got != want {
			t.Errorf("%q found %q, want %q", query, got, want)
		}
	}
}
