package main

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

// TestSeriesTrackingMigrationIsAdditive runs on a throwaway local database
// named by DROPDATE_TEST_DATABASE_DSN, never on the configured one.
func TestSeriesTrackingMigrationIsAdditive(t *testing.T) {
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
	name := fmt.Sprintf("dropdate_test_migrate_%d", time.Now().UnixNano())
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

	dir := filepath.Join("..", "..", "migrations")
	if err := ensureMigrationsTable(db); err != nil {
		t.Fatal(err)
	}
	files, err := readMigrationFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	const added = "027_series_tracking.sql"
	for _, file := range files {
		if file < added {
			if err := applyMigration(db, filepath.Join(dir, file), file); err != nil {
				t.Fatalf("%s: %v", file, err)
			}
		}
	}

	for _, query := range []string{
		`insert into users(id,email,password_hash) values('00000000-0000-0000-0000-000000000001','old@example.test','x')`,
		`insert into saved_titles(user_id,tmdb_id,media_type,title,list_type) select id,1,'tv','Old','follow' from users`,
		`insert into saved_titles(user_id,tmdb_id,media_type,title,list_type) select id,1,'tv','Old','watched' from users`,
		`insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,watched_at,rating) select id,1,1,1,true,now(),9 from users`,
		`insert into episode_progress(user_id,tmdb_id,season_number,episode_number,watched,rating) select id,2,0,1,false,5 from users`,
	} {
		if _, err := db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}

	before := snapshot(t, db)
	raw, err := os.ReadFile(filepath.Join(dir, added))
	if err != nil {
		t.Fatal(err)
	}
	for attempt := 1; attempt <= 2; attempt++ {
		if _, err := db.Exec(string(raw)); err != nil {
			t.Fatalf("attempt %d: %v", attempt, err)
		}
		after := snapshot(t, db)
		delete(after, "series_tracking")
		if fmt.Sprint(after) != fmt.Sprint(before) {
			t.Fatalf("attempt %d changed existing data", attempt)
		}
	}

	var secured bool
	if err := db.QueryRow(`select relrowsecurity from pg_class where oid='series_tracking'::regclass`).Scan(&secured); err != nil || !secured {
		t.Fatalf("row level security: %v %v", secured, err)
	}
}

// snapshot maps every public table to its columns and rows.
func snapshot(t *testing.T, db *sql.DB) map[string]string {
	t.Helper()
	rows, err := db.Query(`select table_name, string_agg(column_name||':'||data_type, ',' order by ordinal_position) from information_schema.columns where table_schema='public' group by table_name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var table, columns string
		if err := rows.Scan(&table, &columns); err != nil {
			t.Fatal(err)
		}
		out[table] = columns
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	rows.Close()
	for table := range out {
		var data string
		if err := db.QueryRow(`select coalesce(string_agg(t::text, ',' order by t::text),'') from ` + pgx.Identifier{table}.Sanitize() + ` t`).Scan(&data); err != nil {
			t.Fatal(err)
		}
		out[table] += "|" + data
	}
	return out
}
