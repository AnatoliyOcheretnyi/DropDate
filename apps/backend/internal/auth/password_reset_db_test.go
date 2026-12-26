package auth

import (
	"context"
	"database/sql"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/testdb"
)

const (
	oldPassword = "OldStr0ng@Pass"
	newPassword = "NewStr0ng@Pass"
)

func resetDB(t *testing.T, cfg Config) (*sql.DB, *Service) {
	t.Helper()
	db := testdb.Open(t)
	cfg.JWTSecret = []byte("reset-db-test-secret")
	cfg.AccessTTL = time.Minute
	cfg.RefreshTTL = time.Hour
	return db, NewService(db, cfg)
}

func register(t *testing.T, s *Service, address string) TokenPair {
	t.Helper()
	pair, err := s.Register(context.Background(), address, oldPassword)
	if err != nil {
		t.Fatal(err)
	}
	return pair
}

func passwordHash(t *testing.T, s *Service, userID string) string {
	t.Helper()
	hash, err := s.users.PasswordHash(context.Background(), userID)
	if err != nil {
		t.Fatal(err)
	}
	return hash
}

func resetTokenFor(t *testing.T, s *Service, userID string) string {
	t.Helper()
	return s.signResetToken(userID, passwordHash(t, s, userID), time.Now().Add(resetTokenTTL))
}

func liveTokens(t *testing.T, db *sql.DB, userID string) (count int) {
	t.Helper()
	if err := db.QueryRow(`select count(*) from refresh_tokens where user_id = $1 and revoked_at is null`, userID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

// waitForLocks returns once n statements in this database wait for a lock.
func waitForLocks(t *testing.T, db *sql.DB, n int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		var waiting int
		if err := db.QueryRow(`select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting >= n {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d statements wait for a lock, want %d", waiting, n)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// holdReset changes the password and revokes the tokens in a transaction that
// stays open, as ReplacePassword does just before it commits.
func holdReset(t *testing.T, db *sql.DB, userID string) *sql.Tx {
	t.Helper()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback() })
	for _, query := range []string{
		`update users set password_hash = 'changed' where id = $1`,
		`update refresh_tokens set revoked_at = now() where user_id = $1 and revoked_at is null`,
	} {
		if _, err := tx.Exec(query, userID); err != nil {
			t.Fatal(err)
		}
	}
	return tx
}

func TestResetPasswordChangesOneUserAndEndsTheirSessions(t *testing.T) {
	db, s := resetDB(t, Config{})
	ctx := context.Background()
	first := register(t, s, "a@example.test")
	second, err := s.Login(ctx, "a@example.test", oldPassword)
	if err != nil {
		t.Fatal(err)
	}
	other := register(t, s, "b@example.test")
	otherHash := passwordHash(t, s, other.User.ID)

	token := resetTokenFor(t, s, first.User.ID)
	// A weak password leaves the link usable.
	if err := s.ResetPassword(ctx, token, "weak"); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("weak password: %v", err)
	}
	if err := s.ResetPassword(ctx, token, newPassword); err != nil {
		t.Fatal(err)
	}
	if err := s.ResetPassword(ctx, token, "Another0@Pass"); !errors.Is(err, ErrInvalidResetToken) {
		t.Fatalf("second use: %v", err)
	}

	if _, err := s.Login(ctx, "a@example.test", oldPassword); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("old password: %v", err)
	}
	if live := liveTokens(t, db, first.User.ID); live != 0 {
		t.Fatalf("%d sessions left", live)
	}
	for _, refresh := range []string{first.RefreshToken, second.RefreshToken} {
		if _, err := s.Refresh(ctx, refresh); !errors.Is(err, ErrInvalidToken) {
			t.Fatalf("old session refreshed: %v", err)
		}
	}
	signedIn, err := s.Login(ctx, "a@example.test", newPassword)
	if err != nil {
		t.Fatalf("new password: %v", err)
	}
	if _, err := s.Refresh(ctx, signedIn.RefreshToken); err != nil {
		t.Fatalf("new session: %v", err)
	}

	if passwordHash(t, s, other.User.ID) != otherHash || liveTokens(t, db, other.User.ID) != 1 {
		t.Fatal("another user was touched")
	}
	var otherVerified bool
	if err := db.QueryRow(`select email_verified_at is not null from users where id = $1`, other.User.ID).Scan(&otherVerified); err != nil {
		t.Fatal(err)
	}
	if otherVerified {
		t.Fatal("another user was verified")
	}
	unknown := s.signResetToken("99999999-9999-9999-9999-999999999999", otherHash, time.Now().Add(time.Minute))
	if err := s.ResetPassword(ctx, unknown, newPassword); !errors.Is(err, ErrInvalidResetToken) {
		t.Fatalf("unknown user: %v", err)
	}
}

func TestResetPasswordVerifiesTheEmail(t *testing.T) {
	db, s := resetDB(t, Config{RequireEmailVerification: true})
	ctx := context.Background()
	var userID string
	if err := db.QueryRow(`insert into users (email, password_hash) values ('new@example.test', 'x') returning id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	if err := s.ResetPassword(ctx, resetTokenFor(t, s, userID), newPassword); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Login(ctx, "new@example.test", newPassword); err != nil {
		t.Fatalf("sign in after reset: %v", err)
	}
}

func TestResetPasswordUsedTwiceAtOnce(t *testing.T) {
	db, s := resetDB(t, Config{})
	userID := register(t, s, "a@example.test").User.ID
	token := resetTokenFor(t, s, userID)

	// Both uses read the old hash, then wait on this row lock.
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`select 1 from users where id = $1 for update`, userID); err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 2)
	for range 2 {
		go func() { results <- s.ResetPassword(context.Background(), token, newPassword) }()
	}
	waitForLocks(t, db, 2)
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	first, second := <-results, <-results
	if first != nil {
		first, second = second, first
	}
	if first != nil || !errors.Is(second, ErrInvalidResetToken) {
		t.Fatalf("want one success and one invalid token, got %v and %v", first, second)
	}
}

func TestSignInDuringResetStartsNoSession(t *testing.T) {
	for name, signIn := range map[string]struct {
		call func(*Service, TokenPair) error
		want error
	}{
		"login": {func(s *Service, _ TokenPair) error {
			_, err := s.Login(context.Background(), "a@example.test", oldPassword)
			return err
		}, ErrInvalidCredentials},
		"refresh": {func(s *Service, pair TokenPair) error {
			_, err := s.Refresh(context.Background(), pair.RefreshToken)
			return err
		}, ErrInvalidToken},
	} {
		t.Run(name, func(t *testing.T) {
			db, s := resetDB(t, Config{})
			pair := register(t, s, "a@example.test")
			tx := holdReset(t, db, pair.User.ID)

			result := make(chan error, 1)
			go func() { result <- signIn.call(s, pair) }()
			waitForLocks(t, db, 1)
			if err := tx.Commit(); err != nil {
				t.Fatal(err)
			}
			if err := <-result; !errors.Is(err, signIn.want) {
				t.Fatalf("got %v, want %v", err, signIn.want)
			}
			if live := liveTokens(t, db, pair.User.ID); live != 0 {
				t.Fatalf("%d sessions survived the reset", live)
			}
		})
	}
}

// The insert itself must wait for an uncommitted reset, not only the statements
// that run before it.
func TestRefreshTokenInsertWaitsForReset(t *testing.T) {
	db, s := resetDB(t, Config{})
	userID := register(t, s, "a@example.test").User.ID
	oldHash := passwordHash(t, s, userID)
	tx := holdReset(t, db, userID)

	result := make(chan error, 1)
	go func() {
		result <- s.tokens.Create(context.Background(), userID, "late", time.Now().Add(time.Hour), oldHash)
	}()
	waitForLocks(t, db, 1)
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-result; !errors.Is(err, errPasswordChanged) {
		t.Fatalf("got %v", err)
	}
	if live := liveTokens(t, db, userID); live != 0 {
		t.Fatalf("%d sessions survived the reset", live)
	}
}

func TestResetRevokesATokenBeingInserted(t *testing.T) {
	db, s := resetDB(t, Config{})
	userID := register(t, s, "a@example.test").User.ID
	token := resetTokenFor(t, s, userID)

	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(insertRefreshTokenSQL, userID, "in-flight", time.Now().Add(time.Hour), passwordHash(t, s, userID)); err != nil {
		t.Fatal(err)
	}
	result := make(chan error, 1)
	go func() { result <- s.ResetPassword(context.Background(), token, newPassword) }()
	waitForLocks(t, db, 1)
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	if live := liveTokens(t, db, userID); live != 0 {
		t.Fatalf("%d sessions survived the reset", live)
	}
}

func TestParallelRefreshesBothSucceed(t *testing.T) {
	db, s := resetDB(t, Config{})
	pair := register(t, s, "a@example.test")

	// Both read the live token before either can revoke it.
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`select 1 from refresh_tokens where user_id = $1 for update`, pair.User.ID); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = s.Refresh(context.Background(), pair.RefreshToken)
		}()
	}
	waitForLocks(t, db, 2)
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	wg.Wait()
	if errs[0] != nil || errs[1] != nil {
		t.Fatalf("parallel refreshes: %v, %v", errs[0], errs[1])
	}
}
