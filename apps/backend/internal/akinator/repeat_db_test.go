package akinator

import (
	"context"
	"testing"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

// Why POST /akinator/result is 'once': each run logs another result.
func TestRepeatResultAddsRow(t *testing.T) {
	db := testdb.Open(t)
	s := NewService(NewStore(db))
	for range 2 {
		if err := s.LogResult(context.Background(), ResultInput{SessionToken: "t", GuessTMDBID: 1, Correct: true}); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := db.QueryRow(`select count(*) from akinator_results`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatalf("rows = %d, want 2", count)
	}
}
