package saved

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

// testDatabase creates a throwaway database with all migrations. It reads only
// its own variable and refuses anything but a local dropdate_test server.
func testDatabase(t *testing.T) *sql.DB {
	t.Helper()
	dsn := os.Getenv("DROPDATE_TEST_DATABASE_DSN")
	if dsn == "" {
		t.Skip("DROPDATE_TEST_DATABASE_DSN is not set")
	}
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid test DSN")
	}
	local := strings.HasPrefix(cfg.Host, "/") || cfg.Host == "localhost" || cfg.Host == "127.0.0.1" || cfg.Host == "::1"
	if !local || !strings.HasPrefix(cfg.Database, "dropdate_test") {
		t.Fatal("the test database must be local and named dropdate_test*")
	}
	admin := stdlib.OpenDB(*cfg)
	name := fmt.Sprintf("dropdate_test_saved_%d", time.Now().UnixNano())
	if _, err := admin.Exec("create database " + name); err != nil {
		t.Fatal(err)
	}
	target := cfg.Copy()
	target.Database = name
	db := stdlib.OpenDB(*target)
	t.Cleanup(func() {
		db.Close()
		if _, err := admin.Exec("drop database " + name + " with (force)"); err != nil {
			t.Error(err)
		}
		admin.Close()
	})
	files, err := filepath.Glob("../../migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatal("no migrations")
	}
	slices.Sort(files)
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(string(raw)); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
	}
	return db
}

func TestSavedDateSurvivesLaterSaves(t *testing.T) {
	db := testDatabase(t)
	service := NewService(NewStore(db))
	ctx := context.Background()
	future := time.Date(time.Now().Year()+1, 9, 30, 0, 0, 0, 0, time.UTC)

	type step struct {
		list, status string
		date         *time.Time
	}
	cases := map[string]struct {
		steps []step
		touch string // list whose stats are updated afterwards
	}{
		"same list again":        {steps: []step{{"follow", "upcoming", &future}, {"follow", "upcoming", nil}}},
		"verdict after follow":   {steps: []step{{"follow", "upcoming", &future}, {"liked", "released", nil}}},
		"watchlist after follow": {steps: []step{{"follow", "upcoming", &future}, {"watchlist", "upcoming", nil}}},
		"older row has date": {
			steps: []step{{"watchlist", "upcoming", nil}, {"follow", "upcoming", &future}},
			touch: "watchlist",
		},
		"move between verdicts": {steps: []step{{"favorite", "upcoming", &future}, {"liked", "released", nil}}},
	}

	id := 0
	for name, tc := range cases {
		id++
		t.Run(name, func(t *testing.T) {
			var user string
			if err := db.QueryRow(`insert into users(email,password_hash) values($1,'x') returning id`,
				fmt.Sprintf("%d@example.test", id)).Scan(&user); err != nil {
				t.Fatal(err)
			}
			for _, s := range tc.steps {
				if _, err := service.Upsert(ctx, UpsertInput{
					UserID: user, TMDBID: 1, MediaType: "movie", Title: "Фільм",
					ListType: s.list, Status: s.status, NextRelease: s.date,
				}); err != nil {
					t.Fatal(err)
				}
			}
			if tc.touch != "" {
				rating := 8
				if err := service.UpdateStats(ctx, user, 1, "movie", tc.touch, &rating, nil, nil); err != nil {
					t.Fatal(err)
				}
			}
			items, err := service.List(ctx, user, "")
			if err != nil || len(items) != 1 {
				t.Fatalf("items %d, err %v", len(items), err)
			}
			if got := items[0].NextRelease; got == nil || !got.Equal(future) {
				t.Fatalf("date = %v, want %v", got, future)
			}
			if items[0].Status != "upcoming" {
				t.Fatalf("status = %q for a future date", items[0].Status)
			}
		})
	}
}
