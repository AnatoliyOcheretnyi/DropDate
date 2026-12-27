package auth

import (
	"context"
	"errors"
	"regexp"
	"testing"
	"time"
)

func TestRepeatUsername(t *testing.T) {
	db, s := resetDB(t, Config{})
	ctx := context.Background()
	u := register(t, s, "a@example.test").User
	row := func() (out string) {
		t.Helper()
		if err := db.QueryRow(`select (to_jsonb(u) - 'updated_at')::text from users u where id=$1`, u.ID).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	// The current name, a new one, and the new one in other letter case.
	for _, name := range []string{u.Username, "kino_fan", "Kino_Fan"} {
		first, err := s.UpdateUsername(ctx, u.ID, name)
		if err != nil {
			t.Fatalf("%q: %v", name, err)
		}
		once := row()
		second, err := s.UpdateUsername(ctx, u.ID, name)
		if err != nil {
			t.Fatalf("%q, second run: %v", name, err)
		}
		if got := row(); got != once || first.Username != second.Username {
			t.Fatalf("%q: row changed:\n%s\n---\n%s", name, once, got)
		}
	}
}

// Why the session, token and letter writes are 'once'.
func TestRepeatSessionWrites(t *testing.T) {
	db, s := resetDB(t, Config{})
	ctx := context.Background()
	pair := register(t, s, "a@example.test")
	if _, err := s.Register(ctx, "a@example.test", oldPassword); !errors.Is(err, ErrEmailExists) {
		t.Fatalf("second registration: %v", err)
	}

	if _, err := s.Refresh(ctx, pair.RefreshToken); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Refresh(ctx, pair.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("second use of a refresh token: %v", err)
	}

	before := liveTokens(t, db, pair.User.ID)
	var login TokenPair
	for range 2 {
		var err error
		if login, err = s.Login(ctx, "a@example.test", oldPassword); err != nil {
			t.Fatal(err)
		}
	}
	if got := liveTokens(t, db, pair.User.ID); got != before+2 {
		t.Fatalf("two sign-ins left %d sessions, had %d", got, before)
	}

	// A second sign-out does no harm; it stays 'once' by the task's criterion.
	for range 2 {
		if err := s.Logout(ctx, login.RefreshToken); err != nil {
			t.Fatal(err)
		}
	}

	reset := resetTokenFor(t, s, pair.User.ID)
	if err := s.ResetPassword(ctx, reset, "another-Passw0rd!"); err != nil {
		t.Fatal(err)
	}
	if err := s.ResetPassword(ctx, reset, "another-Passw0rd!"); !errors.Is(err, ErrInvalidResetToken) {
		t.Fatalf("second reset: %v", err)
	}

	if err := s.DeleteAccount(ctx, pair.User.ID, "another-Passw0rd!"); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteAccount(ctx, pair.User.ID, "another-Passw0rd!"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("second account deletion: %v", err)
	}
}

func TestRepeatVerificationWrites(t *testing.T) {
	outbox := &signupOutbox{}
	_, s := resetDB(t, Config{
		RequireEmailVerification:   true,
		EmailSender:                outbox,
		EmailFrom:                  "from@example.test",
		AppBaseURL:                 "https://dropdate.test",
		EmailVerificationTTL:       time.Hour,
		VerificationResendCooldown: time.Minute,
	})
	ctx := context.Background()
	if _, err := s.Register(ctx, "a@example.test", oldPassword); !errors.Is(err, ErrEmailVerificationRequired) {
		t.Fatal(err)
	}
	// Registration has just sent a letter, so a resend runs into the cooldown.
	var cooldown VerificationResendCooldownError
	if err := s.ResendVerification(ctx, "a@example.test"); !errors.As(err, &cooldown) {
		t.Fatalf("resend after a letter: %v", err)
	}
	match := regexp.MustCompile(`/auth/verify\?token=([A-Za-z0-9_-]+)`).FindStringSubmatch(outbox.sent[0].HTML)
	if match == nil {
		t.Fatal("no verification link in the letter")
	}
	if err := s.VerifyEmail(ctx, match[1]); err != nil {
		t.Fatal(err)
	}
	if err := s.VerifyEmail(ctx, match[1]); !errors.Is(err, ErrVerificationTokenUsed) {
		t.Fatalf("second verification: %v", err)
	}
}
