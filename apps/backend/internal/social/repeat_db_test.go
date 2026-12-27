package social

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

func TestRepeatListItemsAndMembers(t *testing.T) {
	db, a, b := repeatFriends(t)
	ctx := context.Background()
	s := NewService(db)
	list, err := s.CreateList(ctx, a, "Список", "private")
	if err != nil {
		t.Fatal(err)
	}
	state := func() (out string) {
		t.Helper()
		if err := db.QueryRow(`select
			coalesce((select string_agg(to_jsonb(l)::text, E'\n' order by l.id) from shared_lists l), '') ||
			coalesce((select string_agg(to_jsonb(i)::text, E'\n' order by i.id) from shared_list_items i), '') ||
			coalesce((select string_agg(to_jsonb(m)::text, E'\n' order by m.user_id) from shared_list_members m), '')`).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}

	var items []Item
	var once string
	for run := range 2 {
		item, err := s.AddItem(ctx, a, list.ID, 1, "movie", "Фільм", "")
		if err != nil {
			t.Fatalf("add item, run %d: %v", run+1, err)
		}
		items = append(items, item)
		if run == 0 {
			once = state()
		}
	}
	if got := state(); got != once || items[0] != items[1] {
		t.Fatalf("items changed:\n%s\n---\n%s", once, got)
	}

	for _, role := range []string{"viewer", "editor"} {
		if err := s.AddMember(ctx, a, list.ID, b, role); err != nil {
			t.Fatal(err)
		}
		once = state()
		if err := s.AddMember(ctx, a, list.ID, b, role); err != nil {
			t.Fatalf("add member %s, second run: %v", role, err)
		}
		if got := state(); got != once {
			t.Fatalf("members changed:\n%s\n---\n%s", once, got)
		}
	}
}

// Why POST /social/lists and /social/recommendations are 'once'.
func TestRepeatCreatesSecondListAndRecommendation(t *testing.T) {
	db, a, b := repeatFriends(t)
	ctx := context.Background()
	s := NewService(db)
	var ids []string
	for range 2 {
		if _, err := s.CreateList(ctx, a, "Список", "private"); err != nil {
			t.Fatal(err)
		}
		r, err := s.Recommend(ctx, a, b, 1, "movie", "Фільм", "", "")
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, r.ID)
	}
	var lists, recommendations int
	if err := db.QueryRow(`select (select count(*) from shared_lists), (select count(*) from friend_recommendations)`).Scan(&lists, &recommendations); err != nil {
		t.Fatal(err)
	}
	// Distinct ids also mean distinct notification event keys in the handler.
	if lists != 2 || recommendations != 2 || ids[0] == ids[1] {
		t.Fatalf("lists %d, recommendations %d, ids %v", lists, recommendations, ids)
	}
}
