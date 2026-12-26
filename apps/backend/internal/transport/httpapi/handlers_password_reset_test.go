package httpapi

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/auth"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/email"
)

// knownUsers is a database/sql stand-in that answers only the lookup by e-mail,
// so that the real service and router run without PostgreSQL.
type knownUsers struct {
	address string
	gate    chan struct{} // when not nil, the lookup waits until it is closed
}

func (k knownUsers) Connect(context.Context) (driver.Conn, error) { return k, nil }
func (k knownUsers) Driver() driver.Driver                        { return nil }
func (k knownUsers) Prepare(string) (driver.Stmt, error)          { return nil, errors.New("unused") }
func (k knownUsers) Close() error                                 { return nil }
func (k knownUsers) Begin() (driver.Tx, error)                    { return nil, errors.New("unused") }
func (k knownUsers) QueryContext(ctx context.Context, _ string, args []driver.NamedValue) (driver.Rows, error) {
	if k.gate != nil {
		select {
		case <-k.gate:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return &userRows{done: args[0].Value != k.address}, nil
}

type userRows struct{ done bool }

func (r *userRows) Columns() []string {
	return []string{"id", "email", "username", "password_hash", "created_at", "email_verified_at"}
}
func (r *userRows) Close() error { return nil }
func (r *userRows) Next(row []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	copy(row, []driver.Value{"11111111-2222-3333-4444-555555555555", "known@example.test", "known", "stored-hash", time.Now(), nil})
	return nil
}

type recordingSender struct {
	sent chan email.Message
	err  error
}

func (s recordingSender) Send(_ context.Context, msg email.Message) error {
	s.sent <- msg
	return s.err
}

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func passwordServer(t *testing.T, users knownUsers, sender email.Sender, logs io.Writer) http.Handler {
	t.Helper()
	db := sql.OpenDB(users)
	t.Cleanup(func() { db.Close() })
	logger := log.New(logs, "", 0)
	service := auth.NewService(db, auth.Config{
		JWTSecret:   []byte("handler-test-secret"),
		AppBaseURL:  "https://dropdate.test/",
		EmailSender: sender,
		EmailFrom:   "noreply@dropdate.test",
		Logger:      logger,
	})
	return NewServer(nil, service, nil, nil, nil, nil, nil, nil, logger, ServerOptions{}).Routes()
}

func post(handler http.Handler, path, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
	return rec
}

func receive(t *testing.T, sent chan email.Message) email.Message {
	t.Helper()
	select {
	case msg := <-sent:
		return msg
	case <-time.After(5 * time.Second):
		t.Fatal("no letter")
		return email.Message{}
	}
}

func assertSent(t *testing.T, name string, rec *httptest.ResponseRecorder) {
	t.Helper()
	if rec.Code != http.StatusAccepted || rec.Body.String() != "{\"status\":\"sent\"}\n" {
		t.Fatalf("%s: got %d %q", name, rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Set-Cookie") != "" {
		t.Fatalf("%s: unexpected cookie", name)
	}
}

func TestForgotPasswordAnswersTheSameAndLogsNoSecrets(t *testing.T) {
	logs := &syncBuffer{}
	sender := recordingSender{sent: make(chan email.Message, 4), err: errors.New("resend down")}
	handler := passwordServer(t, knownUsers{address: "known@example.test"}, sender, logs)

	assertSent(t, "unknown", post(handler, "/auth/password/forgot", `{"email":"nobody@example.test"}`))
	assertSent(t, "known, failing sender", post(handler, "/auth/password/forgot", `{"email":" Known@Example.test "}`))
	msg := receive(t, sender.sent)
	if msg.To != "known@example.test" || msg.From != "noreply@dropdate.test" {
		t.Fatalf("unexpected letter addresses: %+v", msg)
	}
	for _, want := range []string{"https://dropdate.test/auth/reset#token=v1.", "45 хвилин", "Якщо це не ти, нічого не роби"} {
		if !strings.Contains(msg.HTML, want) {
			t.Fatalf("letter has no %q: %s", want, msg.HTML)
		}
	}
	token := msg.HTML[strings.Index(msg.HTML, "#token=")+len("#token="):]
	token = token[:strings.IndexByte(token, '"')]

	// The failed letter lost its mark, so a repeat sends again.
	deadline := time.After(5 * time.Second)
	for retried := false; !retried; {
		assertSent(t, "repeat", post(handler, "/auth/password/forgot", `{"email":"known@example.test"}`))
		select {
		case <-sender.sent:
			retried = true
		case <-deadline:
			t.Fatal("no second letter after a failure")
		case <-time.After(10 * time.Millisecond):
		}
	}

	// A forged but well-formed token: the lookup by id is not served by the
	// stand-in, so it fails inside the service.
	post(handler, "/auth/password/reset", `{"token":"`+token+`","password":"NewStr0ng@Pass"}`)
	for start := time.Now(); !strings.Contains(logs.String(), "sending failed"); time.Sleep(10 * time.Millisecond) {
		if time.Since(start) > 5*time.Second {
			t.Fatalf("the failure was not logged:\n%s", logs.String())
		}
	}
	for _, secret := range []string{"known@example.test", "nobody@example.test", token, "#token="} {
		if strings.Contains(strings.ToLower(logs.String()), strings.ToLower(secret)) {
			t.Fatalf("log holds %q:\n%s", secret, logs.String())
		}
	}
}

func TestForgotPasswordSuppressesARepeat(t *testing.T) {
	sender := recordingSender{sent: make(chan email.Message, 4)}
	handler := passwordServer(t, knownUsers{address: "known@example.test"}, sender, io.Discard)

	assertSent(t, "first", post(handler, "/auth/password/forgot", `{"email":"known@example.test"}`))
	receive(t, sender.sent)
	assertSent(t, "suppressed", post(handler, "/auth/password/forgot", `{"email":"known@example.test"}`))
	select {
	case <-sender.sent:
		t.Fatal("a second letter within the interval")
	case <-time.After(200 * time.Millisecond):
	}
}

func TestForgotPasswordAnswersBeforeLookupAndSending(t *testing.T) {
	gate := make(chan struct{})
	sent := make(chan email.Message) // unbuffered: Send blocks until the test reads
	handler := passwordServer(t, knownUsers{address: "known@example.test", gate: gate}, recordingSender{sent: sent}, io.Discard)

	// Returns although the lookup is still blocked.
	assertSent(t, "blocked lookup", post(handler, "/auth/password/forgot", `{"email":"known@example.test"}`))
	close(gate)
	receive(t, sent)
}

type resetAuth struct {
	AuthService
	err error
}

func (a resetAuth) RequestPasswordReset(context.Context, string) error  { return a.err }
func (a resetAuth) ResetPassword(context.Context, string, string) error { return a.err }

func TestPasswordEndpointResponses(t *testing.T) {
	const forgot, reset = "/auth/password/forgot", "/auth/password/reset"
	for _, tc := range []struct {
		name, method, path, body string
		auth                     AuthService
		status                   int
		want                     string
	}{
		{"forgot method", http.MethodGet, forgot, ``, resetAuth{}, 405, `{"error":"method not allowed"}`},
		{"reset method", http.MethodGet, reset, ``, resetAuth{}, 405, `{"error":"method not allowed"}`},
		{"forgot without auth", http.MethodPost, forgot, `{}`, nil, 503, `{"error":"auth service unavailable"}`},
		{"reset without auth", http.MethodPost, reset, `{}`, nil, 503, `{"error":"auth service unavailable"}`},
		{"forgot bad JSON", http.MethodPost, forgot, `{`, resetAuth{}, 400, `"code":"invalid_json"`},
		{"reset bad JSON", http.MethodPost, reset, ``, resetAuth{}, 400, `"code":"invalid_json"`},
		{"invalid email", http.MethodPost, forgot, `{}`, resetAuth{err: auth.ErrInvalidEmail}, 400, `"code":"invalid_email"`},
		{"no sender", http.MethodPost, forgot, `{}`, resetAuth{err: auth.ErrEmailUnavailable}, 503, `"code":"email_unavailable"`},
		{"too many letters", http.MethodPost, forgot, `{}`, resetAuth{err: auth.ErrTooManyResetLetters}, 429, `"code":"too_many_requests"`},
		{"invalid token", http.MethodPost, reset, `{}`, resetAuth{err: auth.ErrInvalidResetToken}, 400, `"code":"invalid_token"`},
		{"weak password", http.MethodPost, reset, `{}`, resetAuth{err: auth.PasswordPolicyError{Reasons: []string{"max_length"}}}, 400,
			`"code":"weak_password","details":{"minLength":8,"missing":["max_length"]}`},
		{"failure", http.MethodPost, reset, `{}`, resetAuth{err: errors.New("db down")}, 500, `"code":"internal_error"`},
		{"success", http.MethodPost, reset, `{}`, resetAuth{}, 200, `{"status":"reset"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			handler := NewServer(nil, tc.auth, nil, nil, nil, nil, nil, nil, log.New(io.Discard, "", 0), ServerOptions{}).Routes()
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body)))
			if rec.Code != tc.status || !strings.Contains(rec.Body.String(), tc.want) {
				t.Fatalf("got %d %s, want %d %s", rec.Code, rec.Body.String(), tc.status, tc.want)
			}
			if rec.Header().Get("Set-Cookie") != "" {
				t.Fatal("unexpected cookie")
			}
		})
	}
}

func TestForgotPasswordWithoutSenderIsUnavailableForEveryone(t *testing.T) {
	handler := passwordServer(t, knownUsers{address: "known@example.test"}, nil, io.Discard)
	for _, address := range []string{"known@example.test", "nobody@example.test"} {
		rec := post(handler, "/auth/password/forgot", `{"email":"`+address+`"}`)
		if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), `"code":"email_unavailable"`) {
			t.Fatalf("%s: got %d %s", address, rec.Code, rec.Body.String())
		}
	}
	for _, address := range []string{"", "not-an-address"} {
		rec := post(handler, "/auth/password/forgot", `{"email":"`+address+`"}`)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"code":"invalid_email"`) {
			t.Fatalf("%q: got %d %s", address, rec.Code, rec.Body.String())
		}
	}
}
