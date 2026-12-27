package notifications

import (
	"context"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

func TestRepeatMarkRead(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	s := NewService(NewStore(db))
	var u string
	if err := db.QueryRow(`insert into users(email,password_hash) values('a@example.test','x') returning id`).Scan(&u); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"one", "two"} {
		if _, err := s.CreateIfMissing(ctx, CreateInput{UserID: u, TMDBID: 1, MediaType: "movie", Title: "Фільм", EventType: "release", EventKey: key}); err != nil {
			t.Fatal(err)
		}
	}
	items, err := s.List(ctx, u, 10)
	if err != nil || len(items) != 2 {
		t.Fatalf("items %d, err %v", len(items), err)
	}
	// Everything but read_at, plus whether each row is read.
	state := func() (out string) {
		t.Helper()
		if err := db.QueryRow(`select string_agg((to_jsonb(n) - 'read_at')::text || (read_at is not null)::text, E'\n' order by n.id) from notifications n`).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	twice := func(name string, write func() error) {
		t.Helper()
		run := func() string {
			t.Helper()
			if err := write(); err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			return state()
		}
		if once, again := run(), run(); once != again {
			t.Fatalf("%s: rows changed:\n%s\n---\n%s", name, once, again)
		}
	}
	twice("ids", func() error { return s.MarkRead(ctx, u, []string{items[0].ID}) })
	// What arrives between the two sends stays unread, unlike with "all".
	if _, err := s.CreateIfMissing(ctx, CreateInput{UserID: u, TMDBID: 1, MediaType: "movie", Title: "Фільм", EventType: "release", EventKey: "later"}); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkRead(ctx, u, []string{items[0].ID, items[1].ID}); err != nil {
		t.Fatal(err)
	}
	if unread, err := s.CountUnread(ctx, u); err != nil || unread != 1 {
		t.Fatalf("after a repeat by id: unread %d, err %v", unread, err)
	}
	twice("all", func() error { return s.MarkAllRead(ctx, u) })
	if unread, err := s.CountUnread(ctx, u); err != nil || unread != 0 {
		t.Fatalf("unread %d, err %v", unread, err)
	}
}
