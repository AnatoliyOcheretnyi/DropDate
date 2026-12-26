package auth

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"log"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/email"
	"golang.org/x/crypto/bcrypt"
)

var (
	ErrEmailUnavailable  = errors.New("email sending is not configured")
	ErrInvalidResetToken = errors.New("invalid password reset token")
	// Decided before the account is looked up, so it says nothing about it.
	ErrTooManyResetLetters = errors.New("too many password reset letters in flight")

	errPasswordChanged = errors.New("password changed while signing in")
)

const (
	resetTokenTTL     = 45 * time.Minute
	resetTokenVersion = "v1"
	maxResetTokenLen  = 256
	// bcrypt refuses longer input.
	maxPasswordBytes = 72

	resetLetterInterval = 2 * time.Minute
	resetLetterTimeout  = 10 * time.Second
	maxResetLetters     = 4
	maxResetMarks       = 10000
)

// RequestPasswordReset answers the same for known and unknown addresses: the
// lookup and the sending happen after it has returned.
func (s *Service) RequestPasswordReset(ctx context.Context, address string) error {
	address = normalizeEmail(address)
	if err := validateEmail(address); err != nil {
		return err
	}
	if s.cfg.EmailSender == nil || s.cfg.EmailFrom == "" || s.cfg.AppBaseURL == "" || len(s.cfg.JWTSecret) == 0 {
		return ErrEmailUnavailable
	}

	key := sha256.Sum256([]byte(address))
	now := time.Now()
	switch s.resetLetters.reserve(key, now) {
	case letterSuppressed:
		return nil
	case letterDropped:
		s.logger().Printf("password reset: letter dropped, too many in flight")
		return ErrTooManyResetLetters
	}
	go s.deliverResetLetter(context.WithoutCancel(ctx), address, key, now)
	return nil
}

func (s *Service) deliverResetLetter(ctx context.Context, address string, key [sha256.Size]byte, reservedAt time.Time) {
	sent := false
	defer func() {
		// The panic value is not logged: it could hold the address or the link.
		if recover() != nil {
			s.logger().Printf("password reset: letter delivery panicked")
		}
		s.resetLetters.release(key, reservedAt, sent)
	}()

	ctx, cancel := context.WithTimeout(ctx, resetLetterTimeout)
	defer cancel()

	user, passwordHash, err := s.users.GetByEmail(ctx, address)
	if errors.Is(err, sql.ErrNoRows) {
		sent = true // nothing to retry, and the mark behaves as for a known address
		return
	}
	if err != nil {
		s.logger().Printf("password reset: user lookup failed: %s", redact(err, address))
		return
	}

	token := s.signResetToken(user.ID, passwordHash, time.Now().Add(resetTokenTTL))
	// The token is in the fragment so that it reaches no server log or referrer.
	link := strings.TrimRight(s.cfg.AppBaseURL, "/") + "/auth/reset#token=" + token
	if err := s.cfg.EmailSender.Send(ctx, email.Message{
		From:    s.cfg.EmailFrom,
		To:      user.Email,
		Subject: "Новий пароль для DropDate",
		HTML: "Щоб задати новий пароль для DropDate, перейди за посиланням:<br><br>" +
			"<a href=\"" + link + "\">Задати новий пароль</a><br><br>" +
			"Посилання діє 45 хвилин і спрацює лише один раз.<br><br>" +
			"Якщо це не ти, нічого не роби.",
	}); err != nil {
		s.logger().Printf("password reset: sending failed: %s", redact(err, link, token, user.Email, address))
		return
	}
	sent = true
}

// ResetPassword sets a new password for the user the token was issued to and
// ends all their sessions. It does not sign anyone in.
func (s *Service) ResetPassword(ctx context.Context, token, password string) error {
	userID, ok := parseResetToken(token, time.Now())
	if !ok || len(s.cfg.JWTSecret) == 0 {
		return ErrInvalidResetToken
	}
	oldHash, err := s.users.PasswordHash(ctx, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrInvalidResetToken
	}
	if err != nil {
		return err
	}
	if !s.signedResetToken(token, oldHash) {
		return ErrInvalidResetToken
	}
	if err := validateNewPassword(password); err != nil {
		return err
	}
	newHash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	return s.users.ReplacePassword(ctx, userID, oldHash, string(newHash))
}

// The key depends on the current password hash, so a link stops working once
// the password changes.
func (s *Service) resetMAC(payload, passwordHash string) string {
	key := hmacSHA256(s.cfg.JWTSecret, "dropdate/password-reset/v1\x00"+passwordHash)
	return base64.RawURLEncoding.EncodeToString(hmacSHA256(key, payload))
}

func hmacSHA256(key []byte, message string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(message))
	return mac.Sum(nil)
}

func (s *Service) signResetToken(userID, passwordHash string, expiresAt time.Time) string {
	payload := resetTokenVersion + "." + userID + "." + strconv.FormatInt(expiresAt.Unix(), 10)
	return payload + "." + s.resetMAC(payload, passwordHash)
}

// signedResetToken compares the encoded MACs: decoding base64 would ignore the
// spare bits of the last character and accept an altered token.
func (s *Service) signedResetToken(token, passwordHash string) bool {
	dot := strings.LastIndexByte(token, '.')
	if dot < 0 || len(s.cfg.JWTSecret) == 0 {
		return false
	}
	return hmac.Equal([]byte(token[dot+1:]), []byte(s.resetMAC(token[:dot], passwordHash)))
}

// parseResetToken rejects what needs no database to be rejected. It does not
// check the signature.
func parseResetToken(token string, now time.Time) (userID string, ok bool) {
	if len(token) > maxResetTokenLen {
		return "", false
	}
	parts := strings.Split(token, ".")
	if len(parts) != 4 || parts[0] != resetTokenVersion || !isUUID(parts[1]) {
		return "", false
	}
	expires, err := strconv.ParseInt(parts[2], 10, 64)
	if err != nil || now.Unix() >= expires {
		return "", false
	}
	return parts[1], true
}

func isUUID(value string) bool {
	if len(value) != 36 {
		return false
	}
	for i := range len(value) {
		switch c := value[i]; {
		case i == 8 || i == 13 || i == 18 || i == 23:
			if c != '-' {
				return false
			}
		case (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F'):
			return false
		}
	}
	return true
}

func validateNewPassword(password string) error {
	var policy PasswordPolicyError
	err := validatePassword(password)
	if err != nil && !errors.As(err, &policy) {
		return err
	}
	if len(password) > maxPasswordBytes {
		policy.Reasons = append(slices.Clip(policy.Reasons), "max_length")
	}
	if len(policy.Reasons) > 0 {
		return policy
	}
	return nil
}

func (s *Service) logger() *log.Logger {
	if s.cfg.Logger != nil {
		return s.cfg.Logger
	}
	return log.Default()
}

func redact(err error, secrets ...string) string {
	message := err.Error()
	for _, secret := range secrets {
		if secret != "" {
			message = strings.ReplaceAll(message, secret, "[redacted]")
		}
	}
	return message
}

type letterDecision int

const (
	letterAllowed letterDecision = iota
	letterSuppressed
	letterDropped
)

// resetLetters limits letters in this process: one per address per interval and
// a few at once. The zero value is ready to use.
type resetLetters struct {
	mu       sync.Mutex
	marks    map[[sha256.Size]byte]time.Time
	inFlight int
	wg       sync.WaitGroup
}

// reserve with letterAllowed must be followed by release.
func (l *resetLetters) reserve(key [sha256.Size]byte, now time.Time) letterDecision {
	l.mu.Lock()
	defer l.mu.Unlock()

	// First, whatever the address: a mark outlives only some failures, so an
	// answer that depended on it here would tell whether the account exists.
	if l.inFlight >= maxResetLetters {
		return letterDropped
	}
	if at, ok := l.marks[key]; ok && now.Sub(at) < resetLetterInterval {
		return letterSuppressed
	}
	if l.marks == nil {
		l.marks = make(map[[sha256.Size]byte]time.Time)
	}
	if _, ok := l.marks[key]; !ok && len(l.marks) >= maxResetMarks {
		l.evict(now)
	}
	l.marks[key] = now
	l.inFlight++
	l.wg.Add(1)
	return letterAllowed
}

// evict drops expired marks, and the oldest one if none had expired.
func (l *resetLetters) evict(now time.Time) {
	var oldest [sha256.Size]byte
	var oldestAt time.Time
	for key, at := range l.marks {
		if now.Sub(at) >= resetLetterInterval {
			delete(l.marks, key)
		} else if oldestAt.IsZero() || at.Before(oldestAt) {
			oldest, oldestAt = key, at
		}
	}
	if len(l.marks) >= maxResetMarks {
		delete(l.marks, oldest)
	}
}

// release frees the slot. A letter that was not sent loses its mark, so that a
// repeat works.
func (l *resetLetters) release(key [sha256.Size]byte, reservedAt time.Time, sent bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if !sent && l.marks[key].Equal(reservedAt) {
		delete(l.marks, key)
	}
	l.inFlight--
	l.wg.Done()
}
