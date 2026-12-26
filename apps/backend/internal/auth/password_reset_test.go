package auth

import (
	"context"
	"crypto/sha256"
	"errors"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/email"
)

const resetUser = "11111111-2222-3333-4444-555555555555"

func resetService(secret string) *Service {
	return &Service{cfg: Config{JWTSecret: []byte(secret)}}
}

// accepts applies both checks that ResetPassword makes on a token.
func accepts(s *Service, token, passwordHash string, now time.Time) bool {
	_, ok := parseResetToken(token, now)
	return ok && s.signedResetToken(token, passwordHash)
}

func TestResetToken(t *testing.T) {
	s := resetService("reset-test-secret")
	now := time.Now()
	token := s.signResetToken(resetUser, "hash", now.Add(resetTokenTTL))

	if userID, ok := parseResetToken(token, now); !ok || userID != resetUser || !s.signedResetToken(token, "hash") {
		t.Fatalf("good token rejected: %q", token)
	}
	if len(token) > maxResetTokenLen || resetTokenTTL > time.Hour {
		t.Fatal("token too long or lives too long")
	}
	if accepts(s, token, "hash", now.Add(resetTokenTTL+time.Second)) {
		t.Error("expired token accepted")
	}
	if accepts(s, token, "new hash", now) {
		t.Error("accepted after the password changed")
	}
	if accepts(resetService("other-secret"), token, "hash", now) {
		t.Error("accepted with another secret")
	}
	empty := resetService("")
	if accepts(empty, empty.signResetToken(resetUser, "hash", now.Add(time.Minute)), "hash", now) {
		t.Error("accepted with an empty secret")
	}

	parts := strings.Split(token, ".")
	with := func(i int, value string) string {
		altered := slices.Clone(parts)
		altered[i] = value
		return strings.Join(altered, ".")
	}
	expires, _ := strconv.ParseInt(parts[2], 10, 64)
	// The next character in the alphabet differs only in the spare bits that
	// a base64 decoder would ignore.
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
	mac := parts[3]
	sibling := mac[:len(mac)-1] + string(alphabet[strings.IndexByte(alphabet, mac[len(mac)-1])^1])
	for name, altered := range map[string]string{
		"version":        with(0, "v2"),
		"other user":     with(1, "99999999-2222-3333-4444-555555555555"),
		"later expiry":   with(2, strconv.FormatInt(expires+600, 10)),
		"padded expiry":  with(2, "0"+parts[2]),
		"mac":            with(3, "A"+mac[1:]),
		"last character": with(3, sibling),
		"no mac":         with(3, ""),
		"extra part":     token + ".x",
		"trailing byte":  token + "A",
		"empty":          "",
	} {
		if altered == token {
			continue
		}
		if accepts(s, altered, "hash", now) {
			t.Errorf("%s: accepted %q", name, altered)
		}
	}
}

// The service has no store: any SQL would panic.
func TestResetPasswordRejectsMalformedTokensBeforeSQL(t *testing.T) {
	s := resetService("reset-test-secret")
	later := time.Now().Add(time.Minute)
	for name, token := range map[string]string{
		"empty":    "",
		"garbage":  "a.b.c.d",
		"not UUID": s.signResetToken("user-1", "hash", later),
		"injected": s.signResetToken("11111111-2222-3333-4444-55555555555'", "hash", later),
		"too long": s.signResetToken(resetUser, "hash", later) + strings.Repeat("A", maxResetTokenLen),
		"expired":  s.signResetToken(resetUser, "hash", time.Now().Add(-time.Second)),
	} {
		if err := s.ResetPassword(context.Background(), token, "NewStr0ng@Pass"); !errors.Is(err, ErrInvalidResetToken) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestValidateNewPassword(t *testing.T) {
	longest := "Aa1!" + strings.Repeat("x", maxPasswordBytes-4)
	if err := validateNewPassword(longest); err != nil {
		t.Fatalf("72 bytes rejected: %v", err)
	}
	for password, want := range map[string][]string{
		longest + "x":                           {"max_length"},
		"Aa1!" + strings.Repeat("ї", 35):        {"max_length"}, // 74 bytes, 39 characters
		strings.Repeat("x", maxPasswordBytes+1): {"upper", "digit", "special", "max_length"},
		"short":                                 {"min_length", "upper", "digit", "special"},
	} {
		var policy PasswordPolicyError
		if err := validateNewPassword(password); !errors.As(err, &policy) || !slices.Equal(policy.Reasons, want) {
			t.Errorf("%q: %v %v, want %v", password, err, policy.Reasons, want)
		}
	}
}

// The person must not read "sent" about a letter nobody will send.
func TestRequestPasswordResetSaysWhenItIsBusy(t *testing.T) {
	s := &Service{cfg: Config{EmailSender: noSender{}, EmailFrom: "a@example.test", AppBaseURL: "https://example.test", JWTSecret: []byte("test")}}
	s.resetLetters.inFlight = maxResetLetters
	if err := s.RequestPasswordReset(context.Background(), "person@example.test"); !errors.Is(err, ErrTooManyResetLetters) {
		t.Fatalf("got %v", err)
	}
}

type noSender struct{}

func (noSender) Send(context.Context, email.Message) error { return nil }

func TestResetLetterLimits(t *testing.T) {
	var letters resetLetters
	key := func(i int) [sha256.Size]byte { return sha256.Sum256([]byte(strconv.Itoa(i))) }
	now := time.Now()

	for i := range maxResetLetters {
		if letters.reserve(key(i), now) != letterAllowed {
			t.Fatalf("letter %d refused", i)
		}
	}
	if letters.reserve(key(100), now) != letterDropped {
		t.Fatal("more letters in flight than allowed")
	}
	if letters.reserve(key(0), now) != letterDropped {
		t.Fatal("when busy, an address with a mark is answered differently from one without")
	}
	letters.release(key(0), now, true)
	if letters.reserve(key(100), now) != letterAllowed {
		t.Fatal("a dropped letter left a mark or the slot was not freed")
	}
	letters.release(key(1), now, false)
	if letters.reserve(key(0), now.Add(resetLetterInterval-time.Second)) != letterSuppressed {
		t.Fatal("a repeat within the interval was allowed")
	}
	if letters.reserve(key(1), now) != letterAllowed {
		t.Fatal("a failed letter kept its mark")
	}
	letters.release(key(100), now, true)
	if letters.reserve(key(0), now.Add(resetLetterInterval)) != letterAllowed {
		t.Fatal("a repeat after the interval was refused")
	}
}

func TestResetLetterMarksAreBounded(t *testing.T) {
	var letters resetLetters
	start := time.Now()
	for i := range maxResetMarks + 10 {
		key := sha256.Sum256([]byte(strconv.Itoa(i)))
		at := start.Add(time.Duration(i) * time.Microsecond)
		if letters.reserve(key, at) != letterAllowed {
			t.Fatalf("letter %d refused", i)
		}
		letters.release(key, at, true)
	}
	if len(letters.marks) != maxResetMarks {
		t.Fatalf("%d marks", len(letters.marks))
	}
	if _, ok := letters.marks[sha256.Sum256([]byte("0"))]; ok {
		t.Fatal("the oldest mark was kept")
	}
}
