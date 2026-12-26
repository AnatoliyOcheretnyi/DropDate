package httpapi

import (
	"bytes"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The whole log of a request, the middleware line included, holds nothing about
// the person, whether the event is accepted or rejected.
func TestEventsLogHoldsNothingPersonal(t *testing.T) {
	for _, tc := range []struct {
		body   string
		status int
	}{
		{`{"event":"page_view","properties":{"route":"/shared/[token]"}}`, http.StatusNoContent},
		{`{"event":"page_view","properties":{"route":"/shared/SECRETtoken"}}`, http.StatusBadRequest},
		{`{"event":"SECRETevent"}`, http.StatusBadRequest},
		{`{"event":"` + strings.Repeat("SECRET", 200) + `"}`, http.StatusRequestEntityTooLarge},
	} {
		s := securityTestServer(ServerOptions{MaxBodyBytes: 1 << 20})
		var logs bytes.Buffer
		s.logger = log.New(&logs, "", 0)
		req := httptest.NewRequest(http.MethodPost, "/events?q=SECRETquery", strings.NewReader(tc.body))
		req.Header.Set("Authorization", "Bearer SECRETauth")
		req.Header.Set("Cookie", "dd_refresh=SECRETcookie")
		req.Header.Set("X-Real-IP", "203.0.113.7")
		req.RemoteAddr = "203.0.113.8:1234"
		rec := httptest.NewRecorder()
		s.Routes().ServeHTTP(rec, req)
		if rec.Code != tc.status {
			t.Fatalf("%s: status %d", tc.body, rec.Code)
		}
		if got := logs.String(); strings.Contains(got, "SECRET") || strings.Contains(got, "203.0.113") {
			t.Fatalf("personal data in log: %q", got)
		}
	}
}
