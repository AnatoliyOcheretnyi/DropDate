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
		{`{"event":"taste_picks_started","properties":{"surface":"guest_home"}}`, 204, "", "event=taste_picks_started surface=guest_home\n"},
		{`{"event":"taste_picks_shown","properties":{"count":3,"surface":"guest_home"}}`, 204, "", "event=taste_picks_shown count=3 surface=guest_home\n"},
		{`{"event":"premiere_reminder_set","properties":{"mediaType":"tv","surface":"calendar"}}`, 204, "", "event=premiere_reminder_set mediaType=tv surface=calendar\n"},
		{`{"event":"daily_frame_started","properties":{"surface":"games"}}`, 204, "", "event=daily_frame_started surface=games\n"},
		{`{"event":"daily_frame_finished","properties":{"surface":"games"}}`, 204, "", "event=daily_frame_finished surface=games\n"},
		{`{"event":"mood_started","properties":{"surface":"mood"}}`, 204, "", "event=mood_started surface=mood\n"},
		{`{"event":"signup_opened","properties":{"surface":"title"}}`, 204, "", "event=signup_opened surface=title\n"},
		{`{"event":"signup_submitted","properties":{"surface":"saved"}}`, 204, "", "event=signup_submitted surface=saved\n"},
		{`{"event":"signup_completed"}`, 204, "", "event=signup_completed\n"},
		{`{"event":"offline_opened"}`, 204, "", "event=offline_opened\n"},
		{`{"event":"page_view","properties":{"route":"/offline"}}`, 204, "", "event=page_view route=/offline\n"},
		{`{"event":"page_view","properties":{"route":"/privacy"}}`, 204, "", "event=page_view route=/privacy\n"},
		{`{"event":"page_view","properties":{"route":"/terms"}}`, 204, "", "event=page_view route=/terms\n"},
		{`{"event":"page_view","properties":{"route":"/support"}}`, 204, "", "event=page_view route=/support\n"},
		{`{"event":"page_view","properties":{"route":"/premieres"}}`, 400, "invalid_property", ""},
		{`{"event":"page_view","properties":{"route":"/title/movie/123"}}`, 400, "invalid_property", ""},
		{`{"event":"signup_opened","properties":{"surface":"search"}}`, 400, "invalid_property", ""},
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
