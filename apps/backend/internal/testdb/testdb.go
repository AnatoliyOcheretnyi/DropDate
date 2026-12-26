// Package testdb gives database tests a disposable PostgreSQL database.
package testdb

import (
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

// Open creates a throwaway database with all migrations. It reads only its own
// variable and refuses anything but a local dropdate_test server. Tests in a
// package one level below internal only: the migrations path is relative.
func Open(t *testing.T) *sql.DB {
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
	name := fmt.Sprintf("dropdate_test_tmp_%d", time.Now().UnixNano())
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
			t.Fatal(err)
		}
	}
	return db
}
