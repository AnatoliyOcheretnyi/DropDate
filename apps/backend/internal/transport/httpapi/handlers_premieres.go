package httpapi

import (
	"context"
	"net/http"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

// The range a client may ask for, in days; both ends are included.
const (
	premieresMaxDays = 45
	premieresPast    = 60
	premieresAhead   = 370
)

type premieresResponse struct {
	Items   []release.Premiere `json:"items"`
	Partial bool               `json:"partial,omitempty"`
}

// premieresHandler is public: it lists what comes out between two dates.
func (s *Server) premieresHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w)
		return
	}
	query := r.URL.Query()
	from, fromErr := time.Parse(time.DateOnly, query.Get("from"))
	to, toErr := time.Parse(time.DateOnly, query.Get("to"))
	if fromErr != nil || toErr != nil {
		writeError(w, http.StatusBadRequest, "from and to must be dates as YYYY-MM-DD")
		return
	}
	today := time.Now().UTC().Truncate(24 * time.Hour)
	switch {
	case from.After(to):
		writeError(w, http.StatusBadRequest, "from must not be after to")
		return
	case to.After(from.AddDate(0, 0, premieresMaxDays-1)):
		writeError(w, http.StatusBadRequest, "the range must not be longer than 45 days")
		return
	case from.Before(today.AddDate(0, 0, -premieresPast)) || to.After(today.AddDate(0, 0, premieresAhead)):
		writeError(w, http.StatusBadRequest, "dates must be from 60 days ago to 370 days ahead")
		return
	}
	mediaType := query.Get("type")
	switch mediaType {
	case "":
		mediaType = "all"
	case "movie", "tv", "all":
	default:
		writeError(w, http.StatusBadRequest, "type must be movie, tv or all")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	items, partial, err := s.releases.Premieres(ctx, from, to, mediaType)
	if err != nil {
		s.logger.Printf("premieres %s..%s %s failed: %v", from.Format(time.DateOnly), to.Format(time.DateOnly), mediaType, err)
		writeError(w, http.StatusServiceUnavailable, "premieres are unavailable")
		return
	}
	writeJSON(w, http.StatusOK, premieresResponse{Items: items, Partial: partial})
}
