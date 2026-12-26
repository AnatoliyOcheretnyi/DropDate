package auth

import (
	"context"
	"errors"
	"regexp"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/email"
)

type signupOutbox struct{ sent []email.Message }

func (o *signupOutbox) Send(_ context.Context, msg email.Message) error {
	o.sent = append(o.sent, msg)
	return nil
}

// Refresh tokens are now inserted only while the password hash is unchanged.
// Registration, e-mail verification, sign-in and refresh must still work.
func TestSignUpVerifySignInAndRefreshStillWork(t *testing.T) {
	outbox := &signupOutbox{}
	_, s := resetDB(t, Config{
		RequireEmailVerification: true,
		EmailSender:              outbox,
		EmailFrom:                "from@example.test",
		AppBaseURL:               "https://dropdate.test",
		EmailVerificationTTL:     time.Hour,
	})
	ctx := context.Background()

	if _, err := s.Register(ctx, "new@example.test", oldPassword); !errors.Is(err, ErrEmailVerificationRequired) {
		t.Fatalf("register: %v", err)
	}
	if _, err := s.Login(ctx, "new@example.test", oldPassword); !errors.Is(err, ErrEmailNotVerified) {
		t.Fatalf("login before verification: %v", err)
	}
	if len(outbox.sent) != 1 {
		t.Fatalf("letters = %d, want 1", len(outbox.sent))
	}
	match := regexp.MustCompile(`/auth/verify\?token=([A-Za-z0-9_-]+)`).FindStringSubmatch(outbox.sent[0].HTML)
	if match == nil {
		t.Fatal("no verification link in the letter")
	}
	if err := s.VerifyEmail(ctx, match[1]); err != nil {
		t.Fatalf("verify: %v", err)
	}
	pair, err := s.Login(ctx, "new@example.test", oldPassword)
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	next, err := s.Refresh(ctx, pair.RefreshToken)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if _, err := s.Refresh(ctx, next.RefreshToken); err != nil {
		t.Fatalf("refresh of the rotated token: %v", err)
	}
	if _, err := s.Refresh(ctx, pair.RefreshToken); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("a rotated token was accepted: %v", err)
	}
}
