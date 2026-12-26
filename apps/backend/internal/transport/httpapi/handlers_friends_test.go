package httpapi

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/auth"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/friends"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/notifications"
	"github.com/AnatoliyOcheretnyi/dropdate/internal/social"
)

const friendsCaller = "caller"

var friendsUsers = map[string]auth.User{
	friendsCaller: {ID: friendsCaller, Username: "me", Email: "me@example.test"},
	"stranger":    {ID: "stranger", Username: "stranger", Email: "stranger@example.test"},
	"outgoing":    {ID: "outgoing", Username: "outgoing", Email: "outgoing@example.test"},
	"incoming":    {ID: "incoming", Email: "incoming@example.test"},
	"friend":      {ID: "friend", Username: "friend", Email: "friend@example.test"},
	"noname":      {ID: "noname", Email: "noname@example.test"},
}

type friendsAuth struct {
	AuthService
	actor string
}

func (a *friendsAuth) ParseAccessToken(string) (string, error) { return a.actor, nil }

func (a *friendsAuth) GetByID(_ context.Context, id string) (auth.User, error) {
	if user, ok := friendsUsers[id]; ok {
		return user, nil
	}
	// requireUserID only needs the caller to exist.
	return auth.User{ID: id}, nil
}

// SearchUsers mirrors the store: username prefix or exact e-mail, never the caller.
func (a *friendsAuth) SearchUsers(_ context.Context, callerID, query string, _ int) ([]auth.User, error) {
	var out []auth.User
	for _, id := range []string{"stranger", "outgoing", "incoming", "friend", "noname"} {
		user := friendsUsers[id]
		if id != callerID && (strings.EqualFold(user.Email, query) || user.Username != "" && strings.HasPrefix(user.Username, query)) {
			out = append(out, user)
		}
	}
	return out, nil
}

func (a *friendsAuth) FindByUsernameOrEmail(_ context.Context, query string) (auth.User, error) {
	for _, user := range friendsUsers {
		if user.Username == query || user.Email == query {
			return user, nil
		}
	}
	return auth.User{}, auth.ErrUserNotFound
}

// friendsDB stands in for PostgreSQL: it answers the few statements the friend
// handlers issue and records the title of every stored notification.
type friendsDB struct {
	titles []string
	notes  []string
}

func (d *friendsDB) Connect(context.Context) (driver.Conn, error) { return d, nil }
func (d *friendsDB) Driver() driver.Driver                        { return nil }
func (d *friendsDB) Prepare(string) (driver.Stmt, error)          { return nil, driver.ErrSkip }
func (d *friendsDB) Close() error                                 { return nil }
func (d *friendsDB) Begin() (driver.Tx, error)                    { return nil, driver.ErrSkip }

func (d *friendsDB) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	now := time.Now()
	pairs := map[string][]driver.Value{
		"outgoing": {"f-outgoing", friendsCaller, "outgoing", "pending", now, nil},
		"incoming": {"f-incoming", "incoming", friendsCaller, "pending", now, nil},
		"friend":   {"f-friend", friendsCaller, "friend", "accepted", now, nil},
	}
	switch {
	case strings.Contains(query, "select exists"):
		return &friendsRows{rows: [][]driver.Value{{true}}}, nil
	case strings.Contains(query, "insert into friend_recommendations"):
		return &friendsRows{rows: [][]driver.Value{{"r1", args[0].Value, args[1].Value, int64(1), "movie", "Film", "", "", now}}}, nil
	case strings.Contains(query, "insert into notifications"):
		d.titles = append(d.titles, args[3].Value.(string))
		d.notes = append(d.notes, args[8].Value.(string))
		return &friendsRows{}, nil
	case strings.Contains(query, "join users u on"):
		var rows [][]driver.Value
		for _, id := range []string{"outgoing", "incoming", "friend"} {
			user := friendsUsers[id]
			row := append(append([]driver.Value{}, pairs[id]...), id, user.Username, user.Email, int64(0), int64(0), nil)
			rows = append(rows, row)
		}
		return &friendsRows{rows: rows}, nil
	case strings.Contains(query, "insert into friendships"):
		return &friendsRows{rows: [][]driver.Value{{"f-new", args[0].Value, args[1].Value, "pending", now, nil}}}, nil
	case strings.Contains(query, "from friendships"):
		if row, ok := pairs[args[len(args)-1].Value.(string)]; ok {
			return &friendsRows{rows: [][]driver.Value{row}}, nil
		}
		return &friendsRows{}, nil
	}
	return nil, driver.ErrSkip
}

type friendsRows struct{ rows [][]driver.Value }

func (r *friendsRows) Columns() []string {
	if len(r.rows) == 0 {
		return nil
	}
	return make([]string, len(r.rows[0]))
}
func (r *friendsRows) Close() error { return nil }
func (r *friendsRows) Next(dest []driver.Value) error {
	if len(r.rows) == 0 {
		return io.EOF
	}
	copy(dest, r.rows[0])
	r.rows = r.rows[1:]
	return nil
}

func newFriendsServer(t *testing.T, actor string) (*Server, *friendsDB) {
	t.Helper()
	fake := &friendsDB{}
	db := sql.OpenDB(fake)
	t.Cleanup(func() { _ = db.Close() })
	return &Server{
		auth:          &friendsAuth{actor: actor},
		friends:       friends.NewService(friends.NewStore(db)),
		notifications: notifications.NewService(notifications.NewStore(db)),
		social:        social.NewService(db),
		logger:        log.New(io.Discard, "", 0),
	}, fake
}

func callFriends(handler http.HandlerFunc, method, target, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer token")
	w := httptest.NewRecorder()
	handler(w, r)
	return w
}

func decodeFriends[T any](t *testing.T, w *httptest.ResponseRecorder) T {
	t.Helper()
	var out T
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestFriendSearchHidesStrangerEmail(t *testing.T) {
	s, _ := newFriendsServer(t, friendsCaller)
	for query, status := range map[string]string{
		"stranger@example.test": "none",
		"stranger":              "none",
		"noname@example.test":   "none",
		"outgoing":              "pending_outgoing",
		"incoming@example.test": "pending_incoming",
		"friend":                "accepted",
	} {
		w := callFriends(s.friendSearchHandler, http.MethodGet, "/friends/search?query="+query, "")
		body := decodeFriends[struct{ Results []friendSearchResult }](t, w)
		if len(body.Results) != 1 || body.Results[0].Status != status {
			t.Fatalf("%s: unexpected results %s", query, w.Body.String())
		}
		if status == "accepted" {
			if body.Results[0].User.Email != "friend@example.test" {
				t.Fatalf("accepted friend lost the e-mail: %s", w.Body.String())
			}
		} else if strings.Contains(w.Body.String(), "@") || !strings.Contains(w.Body.String(), `"email":""`) {
			t.Fatalf("%s leaks or drops the e-mail field: %s", query, w.Body.String())
		}
	}
}

func TestFriendListShowsEmailOnlyForAcceptedFriends(t *testing.T) {
	s, _ := newFriendsServer(t, friendsCaller)
	w := callFriends(s.friendsHandler, http.MethodGet, "/friends", "")
	body := decodeFriends[struct {
		Friends, Incoming, Outgoing []friendshipResponse
	}](t, w)
	if len(body.Friends) != 1 || len(body.Incoming) != 1 || len(body.Outgoing) != 1 {
		t.Fatalf("unexpected buckets: %s", w.Body.String())
	}
	if body.Friends[0].User.Email != "friend@example.test" {
		t.Fatalf("accepted friend lost the e-mail: %s", w.Body.String())
	}
	if body.Incoming[0].User.Email != "" || body.Outgoing[0].User.Email != "" {
		t.Fatalf("pending request leaks an e-mail: %s", w.Body.String())
	}
}

func TestSendFriendRequest(t *testing.T) {
	for _, tc := range []struct {
		name, body, target string
		status             int
	}{
		{"query only, as old clients send it", `{"query":"stranger"}`, "stranger", 200},
		{"exact e-mail only", `{"query":"noname@example.test"}`, "noname", 200},
		{"person without username by search text and id", `{"query":"noname@example.test","userId":"noname"}`, "noname", 200},
		{"id picks one of several matches", `{"query":"stranger","userId":"stranger"}`, "stranger", 200},
		// A bare id must not work: the public list link exposes the owner's id.
		{"id outside the search result", `{"query":"friend","userId":"stranger"}`, "", 404},
		{"id without a query", `{"userId":"stranger"}`, "", 400},
		{"id with a short query", `{"query":"st","userId":"stranger"}`, "", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, fake := newFriendsServer(t, friendsCaller)
			w := callFriends(s.friendRequestsHandler, http.MethodPost, "/friends/requests", tc.body)
			if w.Code != tc.status {
				t.Fatalf("status %d, want %d: %s", w.Code, tc.status, w.Body.String())
			}
			if tc.status != 200 {
				if len(fake.titles) != 0 {
					t.Fatalf("unexpected notification: %v", fake.titles)
				}
				return
			}
			body := decodeFriends[friendshipResponse](t, w)
			if body.User.ID != tc.target {
				t.Fatalf("target %q, want %q", body.User.ID, tc.target)
			}
			if strings.Contains(w.Body.String(), "@") || !strings.Contains(w.Body.String(), `"email":""`) {
				t.Fatalf("response leaks or drops the e-mail field: %s", w.Body.String())
			}
		})
	}
}

func TestFriendRequestNotificationNeverNamesTheEmail(t *testing.T) {
	s, fake := newFriendsServer(t, "noname")
	w := callFriends(s.friendRequestsHandler, http.MethodPost, "/friends/requests", `{"query":"stranger"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	if len(fake.titles) != 1 || fake.titles[0] != "Користувач" {
		t.Fatalf("notification titles %q", fake.titles)
	}
}

func TestRecommendationNotificationNeverNamesTheEmail(t *testing.T) {
	s, fake := newFriendsServer(t, "noname")
	w := callFriends(s.socialRecommendationsHandler, http.MethodPost, "/social/recommendations",
		`{"recipientId":"friend","tmdbId":1,"mediaType":"movie","title":"Film","message":"подивись"}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", w.Code, w.Body.String())
	}
	if len(fake.notes) != 1 || fake.notes[0] != "Друг\nподивись" {
		t.Fatalf("notification notes %q", fake.notes)
	}
}

func TestStoredNotificationsAreMaskedOnRead(t *testing.T) {
	for _, tc := range []struct {
		name, event, title, note, wantTitle, wantNote string
	}{
		{"request", "friend_request", "a@b.c", "", "Користувач", ""},
		{"accepted", "friend_accepted", "a@b.c", "", "Користувач", ""},
		{"request with username", "friend_request", "ann", "", "ann", ""},
		{"recommendation", "friend_recommendation", "Film", "a@b.c\nподивись", "Film", "Друг\nподивись"},
		{"recommendation without message", "friend_recommendation", "Film", "a@b.c", "Film", "Друг"},
		{"address in the message stays", "friend_recommendation", "Film", "ann\nпиши на x@y.z", "Film", "ann\nпиши на x@y.z"},
		{"other events untouched", "release", "Title @ home", "Ep @1", "Title @ home", "Ep @1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := mapNotification(notifications.Notification{EventType: tc.event, Title: tc.title, EpisodeName: tc.note})
			if got.Title != tc.wantTitle || got.EpisodeName != tc.wantNote {
				t.Fatalf("got %q / %q, want %q / %q", got.Title, got.EpisodeName, tc.wantTitle, tc.wantNote)
			}
		})
	}
}
