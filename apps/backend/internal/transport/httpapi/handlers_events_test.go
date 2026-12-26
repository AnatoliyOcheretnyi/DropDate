package httpapi

import (
	"bytes"
	"encoding/json"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEvents(t *testing.T) {
	const page = `{"event":"page_view"}`
	for _, tc := range []struct {
		body       string
		status     int
		code, line string
	}{
		{`{"event":"title_saved","properties":{"mediaType":"movie","listType":"follow"}}`, 204, "", "event=title_saved listType=follow mediaType=movie\n"},
		{`{"event":"page_view","properties":{"route":"/title/[mediaType]/[id]"}}`, 204, "", "event=page_view route=/title/[mediaType]/[id]\n"},
		{page + strings.Repeat(" ", 1024-len(page)), 204, "", "event=page_view\n"},
		{page + strings.Repeat(" ", 1025-len(page)), 413, "", ""},
		{`{"event":"private"}`, 400, "unknown_event", ""},
		{`{}`, 400, "unknown_event", ""},
		{`null`, 400, "invalid_json", ""},
		{page + page, 400, "invalid_json", ""},
		{`{"event":null}`, 400, "invalid_json", ""},
		{`{"event":"page_view","private":1}`, 400, "invalid_json", ""},
		{`{"event":"page_view","properties":[]}`, 400, "invalid_json", ""},
		{`{"event":"page_view","properties":{"private":"home"}}`, 400, "invalid_property", ""},
		{`{"event":"page_view","properties":{"route":"/friends/123"}}`, 400, "invalid_property", ""},
		{`{"event":"page_view","properties":{"route":"/search?q=private"}}`, 400, "invalid_property", ""},
		{`{"event":"page_view","properties":{"route":"/shared/private"}}`, 400, "invalid_property", ""},
		{`{"event":"page_view","properties":{"route":"/auth/verify?token=private"}}`, 400, "invalid_property", ""},
		{`{"event":"recommendations_shown","properties":{"count":50,"surface":"home"}}`, 204, "", "event=recommendations_shown count=50 surface=home\n"},
		{`{"event":"page_view","properties":{"count":1.5}}`, 400, "invalid_property", ""},
		{`{"event":"page_view","properties":{"count":"1"}}`, 400, "invalid_property", ""},
		{`{"event":"page_view","properties":{"count":51}}`, 400, "invalid_property", ""},
	} {
		t.Run(tc.body, func(t *testing.T) {
			s := securityTestServer(ServerOptions{})
			var logs bytes.Buffer
			s.logger = log.New(&logs, "", 0)
			req := httptest.NewRequest(http.MethodPost, "/events", strings.NewReader(tc.body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer private")
			req.Header.Set("Cookie", "session=private")
			rec := httptest.NewRecorder()
			s.eventsHandler(rec, req)
			if rec.Code != tc.status || logs.String() != tc.line {
				t.Fatalf("status %d log %q", rec.Code, logs.String())
			}
			if tc.status == 204 && rec.Body.Len() != 0 {
				t.Fatal("expected empty response")
			}
			if tc.status == 400 {
				var response map[string]string
				if json.Unmarshal(rec.Body.Bytes(), &response) != nil || response["code"] != tc.code || response["error"] == "" || len(response) != 2 {
					t.Fatalf("unexpected error %s", rec.Body.String())
				}
			}
		})
	}
}

func TestEventsRateLimit(t *testing.T) {
	s := securityTestServer(ServerOptions{RateLimits: RateLimitConfig{GeneralPerMinute: 1}})
	router := s.Routes()
	post := func() *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest("POST", "/events", strings.NewReader(`{"event":"page_view"}`)))
		return rec
	}
	if rec := post(); rec.Code != 204 {
		t.Fatalf("first event: %d", rec.Code)
	}
	if rec := post(); rec.Code != 429 || rec.Header().Get("Retry-After") != "60" {
		t.Fatalf("second event: %d %v", rec.Code, rec.Header())
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest("POST", "/home", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("home: %d", rec.Code)
	}
}
