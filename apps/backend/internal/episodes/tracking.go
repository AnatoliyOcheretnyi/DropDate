package episodes

// Pure rules of series tracking: no I/O. episode_progress is the only record of
// watched marks; series_tracking holds what the person did by hand. Status and
// current episode are computed from both plus series metadata.
//
// Notation: mark time = coalesce(watched_at, epoch), never updated_at (rating
// bumps it). anyAt = latest watched mark; regAt = latest mark with season > 0;
// latest = the mark at regAt with the highest (season, episode).
//
//  1. Status. 'cleared' with status_at >= anyAt (or no marks): not in progress.
//     'in_progress': candidate. Otherwise: candidate if anything is watched.
//  2. Completion (known metadata only): an Ended or Canceled series with every
//     aired regular episode watched is out, unless a rewatch is active or it was
//     set in progress by hand after regAt (then S1E1, rewatching).
//  3. Position. The stored one is effective until a later watched mark (regular
//     marks for a regular position, any mark for a special). Otherwise it is the
//     first unwatched regular episode after latest, crossing seasons; a series
//     with only specials stays in season 0.
//
// A rewatch is active while its flag is set, neither the last aired regular
// episode nor the one that was last when it started has a mark later than the
// position, and the current episode is not beyond the furthest watched one.
// After a later mark it moves to the episode right after latest, watched or not.
//
// Finished after the release (the home strip keeps such a series): a mark is old
// if its time is before finishedCutoff (an undated one has the epoch). Writing a
// mark replaces its time, so the write first keeps the keys of the old marks it
// touches. A completed series counts if at least one aired regular episode has a
// mark that is neither old nor kept. See apps/backend/docs/continue-watching.md.

import (
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/release"
)

const (
	statusInProgress = "in_progress"
	statusCleared    = "cleared"

	availabilityAired    = "aired"
	availabilityUpcoming = "upcoming"
	availabilityUnknown  = "unknown"

	airDateLayout = "2006-01-02"
)

// finishedCutoff separates series finished before the release of the
// "watched" card from those finished after it.
//
// RELEASE CONDITION: it must not be earlier than the moment the new backend is
// running in production. Before deploying, check it, and move it past the planned
// deploy if the deploy would not come before it. After a rollback to the old
// backend, move it past the next deploy again. The old backend rewrites
// watched_at without keeping old marks, so an early value cannot be repaired.
var finishedCutoff = time.Date(2026, time.December, 25, 6, 0, 0, 0, time.UTC)

type epKey struct{ Season, Episode int }

// String is the form kept in series_snapshot.watchedBeforeRelease.
func (a epKey) String() string { return strconv.Itoa(a.Season) + ":" + strconv.Itoa(a.Episode) }

func (a epKey) less(b epKey) bool {
	return a.Season < b.Season || (a.Season == b.Season && a.Episode < b.Episode)
}

// mark is one watched episode.
type mark struct {
	epKey
	At time.Time
}

// trackRow is a series_tracking row; the zero value means "no row".
type trackRow struct {
	Status     string
	StatusAt   time.Time
	Position   *epKey
	PositionAt time.Time
	Rewatch    bool
	// RewatchEnd is the last aired episode when the rewatch started, so that
	// episodes aired later cannot revive a finished one. nil if unknown then.
	RewatchEnd *epKey
}

type resolved struct {
	InProgress, Completed, Rewatch bool
	Current                        *epKey
	Availability, AirDate          string
	UpdatedAt                      time.Time
	WatchedCount, EpisodeCount     int

	allWatched    bool
	effective     bool // the stored position is the current one
	storedRewatch bool // the stored rewatch flag is still active
	needsSeason   bool // season episodes are required for Availability/AirDate
}

type history struct {
	watched        map[epKey]time.Time
	anyAt, regAt   time.Time
	latest         *epKey // latest regular mark
	latestSpecial  *epKey
	furthest       *epKey // furthest watched regular episode
	seasonFurthest map[int]int
}

func readHistory(marks []mark) history {
	h := history{watched: map[epKey]time.Time{}, seasonFurthest: map[int]int{}}
	var specialAt time.Time
	for _, m := range marks {
		h.watched[m.epKey] = m.At
		if h.anyAt.IsZero() || m.At.After(h.anyAt) {
			h.anyAt = m.At
		}
		h.seasonFurthest[m.Season] = max(h.seasonFurthest[m.Season], m.Episode)
		k := m.epKey
		if m.Season == 0 {
			if h.latestSpecial == nil || m.At.After(specialAt) || (m.At.Equal(specialAt) && h.latestSpecial.less(k)) {
				h.latestSpecial, specialAt = &k, m.At
			}
			continue
		}
		if h.latest == nil || m.At.After(h.regAt) || (m.At.Equal(h.regAt) && h.latest.less(k)) {
			h.latest, h.regAt = &k, m.At
		}
		if h.furthest == nil || h.furthest.less(k) {
			h.furthest = &k
		}
	}
	return h
}

func (h history) has(k epKey) bool { _, ok := h.watched[k]; return ok }

// candidate is rule 1: it needs no metadata.
func candidate(h history, row trackRow) bool {
	switch {
	case row.Status == statusCleared && (len(h.watched) == 0 || !row.StatusAt.Before(h.anyAt)):
		return false
	case row.Status == statusInProgress:
		return true
	default:
		return len(h.watched) > 0
	}
}

// catalog is the episode numbering derived from metadata.
type catalog struct {
	meta    *release.SeriesSummary
	lengths map[int]int // seasons that have episodes
	regular []int       // regular season numbers with episodes, ascending
	today   time.Time
}

func newCatalog(meta *release.SeriesSummary, today time.Time) catalog {
	c := catalog{meta: meta, lengths: map[int]int{}, today: today}
	if meta == nil {
		return c
	}
	for _, s := range meta.Seasons {
		if s.EpisodeCount > 0 {
			c.lengths[s.SeasonNumber] = s.EpisodeCount
		}
	}
	if n := meta.Next; n != nil {
		// Only the very next number extends a season, so absolute numbering
		// does not explode into invented episodes.
		if n.Episode == c.lengths[n.Season]+1 {
			c.lengths[n.Season] = n.Episode
		}
	}
	for season := range c.lengths {
		if season > 0 {
			c.regular = append(c.regular, season)
		}
	}
	slices.Sort(c.regular)
	return c
}

func keyOf(e *release.SeriesEpisode) epKey { return epKey{e.Season, e.Episode} }

// airedBy reports whether a YYYY-MM-DD date is today or earlier.
func airedBy(date string, today time.Time) bool {
	t, err := time.Parse(airDateLayout, strings.TrimSpace(date))
	return err == nil && !t.After(today)
}

func (c catalog) aired(k epKey) bool {
	if c.meta == nil {
		return false
	}
	if n := c.meta.Next; n != nil && keyOf(n) == k && airedBy(n.AirDate, c.today) {
		return true
	}
	// A special as the latest aired episode says nothing about regular seasons.
	last := c.meta.Last
	return last != nil && (last.Season > 0 || k.Season == 0) && !keyOf(last).less(k)
}

// each walks the listed regular episodes in order until fn returns false.
func (c catalog) each(fn func(epKey) bool) {
	for _, season := range c.regular {
		for episode := 1; episode <= c.lengths[season]; episode++ {
			if !fn(epKey{season, episode}) {
				return
			}
		}
	}
}

func (c catalog) allWatched(h history) bool {
	if c.meta == nil || c.meta.Last == nil || len(c.regular) == 0 {
		return false
	}
	if !strings.EqualFold(c.meta.Status, "Ended") && !strings.EqualFold(c.meta.Status, "Canceled") {
		return false
	}
	all, anyAired := true, false
	c.each(func(k epKey) bool {
		if c.aired(k) {
			anyAired, all = true, h.has(k)
		}
		return all
	})
	return anyAired && all
}

func (c catalog) lastAired() (last epKey, ok bool) {
	c.each(func(k epKey) bool {
		if c.aired(k) {
			last, ok = k, true
		}
		return true
	})
	return last, ok
}

// finishedAfter reports whether the completion of a series happened at or after
// cutoff. kept holds the episodes that were watched before it and marked again
// since. The caller checks that the series is completed.
func (c catalog) finishedAfter(h history, kept map[string]bool, cutoff time.Time) bool {
	after := false
	c.each(func(k epKey) bool {
		at, watched := h.watched[k]
		after = watched && c.aired(k) && !at.Before(cutoff) && !kept[k.String()]
		return !after
	})
	return after
}

// successor is the episode right after k, watched or not.
func (c catalog) successor(h history, k epKey) (epKey, bool) {
	next := epKey{k.Season, k.Episode + 1}
	if c.meta == nil {
		if next.Episode > h.seasonFurthest[k.Season] {
			later := 0
			for season := range h.seasonFurthest {
				if season > k.Season && (later == 0 || season < later) {
					later = season
				}
			}
			if later > 0 {
				return epKey{later, 1}, true
			}
		}
		return next, true
	}
	if next.Episode <= c.lengths[k.Season] {
		return next, true
	}
	for _, season := range c.regular {
		if season > k.Season {
			return epKey{season, 1}, true
		}
	}
	return epKey{}, false
}

// automatic is the position derived from the marks alone.
func (c catalog) automatic(h history) epKey {
	switch {
	case h.latest != nil:
		return c.afterLatest(h)
	case h.latestSpecial != nil:
		return c.nextSpecial(h)
	default:
		return epKey{1, 1}
	}
}

func (c catalog) afterLatest(h history) epKey {
	from := *h.latest
	if c.meta == nil {
		k := epKey{from.Season, from.Episode + 1}
		for h.has(k) {
			k.Episode++
		}
		return k
	}
	ended := strings.EqualFold(c.meta.Status, "Ended") || strings.EqualFold(c.meta.Status, "Canceled")
	var after, gap *epKey
	c.each(func(k epKey) bool {
		if h.has(k) || (ended && !c.aired(k)) {
			return true
		}
		if from.less(k) {
			after = &k
			return false
		}
		if gap == nil && ended {
			gap = &k
		}
		return true
	})
	switch {
	case after != nil:
		return *after
	case gap != nil:
		return *gap
	}
	if n := c.meta.Next; n != nil && n.Season > 0 && from.less(keyOf(n)) && !h.has(keyOf(n)) {
		return keyOf(n)
	}
	base := from.Season
	if len(c.regular) > 0 {
		base = max(base, c.regular[len(c.regular)-1])
	}
	following := 0
	for _, s := range c.meta.Seasons {
		if s.SeasonNumber > base && (following == 0 || s.SeasonNumber < following) {
			following = s.SeasonNumber
		}
	}
	if following == 0 {
		following = base + 1
	}
	return epKey{following, 1}
}

func (c catalog) nextSpecial(h history) epKey {
	count := c.lengths[0]
	if c.meta == nil {
		k := epKey{0, h.latestSpecial.Episode + 1}
		for h.has(k) {
			k.Episode++
		}
		return k
	}
	for _, start := range []int{h.latestSpecial.Episode + 1, 1} {
		for episode := start; episode <= count; episode++ {
			if k := (epKey{0, episode}); !h.has(k) {
				return k
			}
		}
	}
	return epKey{0, max(count, h.seasonFurthest[0]) + 1}
}

func resolve(marks []mark, row trackRow, meta *release.SeriesSummary, today time.Time) resolved {
	h := readHistory(marks)
	c := newCatalog(meta, today)
	r := resolved{InProgress: candidate(h, row), allWatched: c.allWatched(h)}

	var current epKey
	if p := row.Position; p != nil {
		if p.Season > 0 {
			r.effective = h.latest == nil || !row.PositionAt.Before(h.regAt)
		} else {
			r.effective = len(h.watched) == 0 || !row.PositionAt.Before(h.anyAt)
		}
	}
	if row.Rewatch && row.Position != nil {
		var next epKey
		ok := true
		switch {
		case r.effective:
			next = *row.Position
		case h.latest != nil:
			next, ok = c.successor(h, *h.latest)
		default:
			ok = false
		}
		if ok && h.furthest != nil && !h.furthest.less(next) {
			// An unwatched episode has the zero time, never after the position.
			last, found := c.lastAired()
			ended := found && h.watched[last].After(row.PositionAt) ||
				row.RewatchEnd != nil && h.watched[*row.RewatchEnd].After(row.PositionAt)
			if !ended {
				r.storedRewatch, current = true, next
			}
		}
	}
	switch {
	case r.storedRewatch:
	case r.effective:
		current = *row.Position
	default:
		current = c.automatic(h)
	}

	r.Rewatch = r.InProgress && r.storedRewatch
	if r.InProgress && r.allWatched && !r.storedRewatch {
		if row.Status == statusInProgress && row.StatusAt.After(h.regAt) {
			if !r.effective {
				current, r.Rewatch = epKey{1, 1}, true
			}
		} else {
			r.InProgress = false
		}
	}
	r.Completed = r.allWatched && !r.InProgress

	r.UpdatedAt = h.anyAt
	for _, at := range []time.Time{row.StatusAt, row.PositionAt} {
		if at.After(r.UpdatedAt) {
			r.UpdatedAt = at
		}
	}
	if !r.InProgress && len(h.watched) == 0 && row.Position == nil {
		return r
	}
	r.Current = &current
	for k := range h.watched {
		if k.Season == current.Season {
			r.WatchedCount++
		}
	}
	r.EpisodeCount = c.lengths[current.Season]
	switch {
	case meta == nil:
		r.Availability = availabilityUnknown
	case current.Season == 0:
		r.Availability, r.needsSeason = availabilityUnknown, true
	case c.aired(current):
		r.Availability = availabilityAired
	default:
		r.Availability = availabilityUpcoming
		if n := meta.Next; n != nil && keyOf(n) == current {
			r.AirDate = n.AirDate
		} else {
			r.needsSeason = r.EpisodeCount > 0
		}
	}
	return r
}

// applySeason completes a resolved state that needsSeason. On error the state
// keeps its fallback: upcoming without a date, or unknown for specials.
func (r *resolved) applySeason(items []release.Episode, err error, today time.Time) {
	if err != nil {
		return
	}
	special := r.Current.Season == 0
	if special {
		r.Availability = availabilityUpcoming
	}
	// The season's dates outrank a summary that lags behind a batch release.
	for _, item := range items {
		if item.EpisodeNumber != r.Current.Episode {
			continue
		}
		if airedBy(item.AirDate, today) {
			r.Availability = availabilityAired
			return
		}
		r.AirDate = item.AirDate
	}
}

// trackingChange is exactly one of a status toggle or a position.
type trackingChange struct {
	InProgress *bool
	Position   *epKey
}

// decide returns the row to store, and false when the request changes nothing.
// It works on the resolved state, never on the raw status column alone.
func decide(marks []mark, row trackRow, meta *release.SeriesSummary, now, today time.Time, change trackingChange) (trackRow, bool) {
	h := readHistory(marks)
	r := resolve(marks, row, meta, today)
	var end *epKey
	if last, found := newCatalog(meta, today).lastAired(); found {
		end = &last
	}
	switch {
	case change.Position != nil:
		p := *change.Position
		if r.InProgress && r.effective && row.Status == statusInProgress && *row.Position == p {
			return row, false
		}
		rewatch := p.Season > 0 && (h.has(p) || (h.furthest != nil && p.less(*h.furthest)))
		if !rewatch {
			end = nil
		}
		return trackRow{statusInProgress, now, &p, now, rewatch, end}, true
	case *change.InProgress:
		// Restarting a finished series comes before the no-op check.
		if r.allWatched && (!r.InProgress || (!r.storedRewatch && !r.effective)) {
			return trackRow{statusInProgress, now, &epKey{1, 1}, now, true, end}, true
		}
		if r.InProgress && row.Status == statusInProgress && (meta != nil || !row.StatusAt.Before(h.anyAt)) {
			return row, false
		}
		row.Status, row.StatusAt = statusInProgress, now
		return row, true
	default:
		if row.Status == statusCleared && (len(h.watched) == 0 || !row.StatusAt.Before(h.anyAt)) {
			return row, false
		}
		row.Status, row.StatusAt = statusCleared, now
		if row.Rewatch {
			row.Position, row.PositionAt, row.Rewatch, row.RewatchEnd = nil, time.Time{}, false, nil
		}
		return row, true
	}
}
