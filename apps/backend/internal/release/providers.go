package release

import (
	"context"
	"errors"

	"github.com/AnatoliyOcheretnyi/dropdate/internal/tmdb"
)

// ReleaseProvider повертає наступний реліз для конкретного джерела.
type ReleaseProvider interface {
	Name() string
	NextRelease(ctx context.Context, title string) (Info, error)
}

// SuggestionProvider формує підказки для автодоповнення.
type SuggestionProvider interface {
	Name() string
	Suggestions(ctx context.Context, query string, limit int) ([]Suggestion, error)
}

// NewTMDBProvider адаптує tmdb.Client до ReleaseProvider.
func NewTMDBProvider(client *tmdb.Client) ReleaseProvider {
	if client == nil {
		return nil
	}
	return &tmdbReleaseProvider{client: client}
}

type tmdbReleaseProvider struct {
	client *tmdb.Client
}

func (p *tmdbReleaseProvider) Name() string {
	return "tmdb"
}

func (p *tmdbReleaseProvider) NextRelease(ctx context.Context, title string) (Info, error) {
	info, err := p.client.NextRelease(ctx, title)
	if err != nil {
		if errors.Is(err, tmdb.ErrNotFound) {
			return Info{}, ErrNotFound
		}
		return Info{}, err
	}

	return Info{
		Title:       info.Title,
		Type:        info.Type,
		NextRelease: info.NextRelease,
		Source:      info.Source,
		PosterURL:   info.PosterURL,
		BackdropURL: info.BackdropURL,
		Status:      info.Status,
	}, nil
}

func (p *tmdbReleaseProvider) LookupByID(ctx context.Context, id int, mediaType string) (Info, error) {
	info, err := p.client.LookupByID(ctx, id, mediaType)
	if err != nil {
		if errors.Is(err, tmdb.ErrNotFound) {
			return Info{}, ErrNotFound
		}
		return Info{}, err
	}

	return Info{
		Title:       info.Title,
		Type:        info.Type,
		NextRelease: info.NextRelease,
		Source:      info.Source,
		PosterURL:   info.PosterURL,
		BackdropURL: info.BackdropURL,
		Status:      info.Status,
	}, nil
}

// NewTMDBSuggestionProvider створює SuggestionProvider поверх TMDB.
func NewTMDBSuggestionProvider(client *tmdb.Client) SuggestionProvider {
	if client == nil {
		return nil
	}
	return &tmdbSuggestionProvider{client: client}
}

type tmdbSuggestionProvider struct {
	client *tmdb.Client
}

func (p *tmdbSuggestionProvider) LocalizeTitles(ctx context.Context, items []Suggestion) []Suggestion {
	input := make([]tmdb.Suggestion, len(items))
	for i, item := range items {
		input[i] = tmdb.Suggestion{ID: item.ID, MediaType: item.MediaType, Title: item.Title}
	}
	localized := p.client.LocalizeTitles(ctx, input)
	out := append([]Suggestion(nil), items...)
	for i := range out {
		out[i].Title = localized[i].Title
		out[i].Translation = mapTranslationInfo(localized[i].Translation)
	}
	return out
}

func (p *tmdbSuggestionProvider) Name() string {
	return "tmdb"
}

func (p *tmdbSuggestionProvider) Suggestions(ctx context.Context, query string, limit int) ([]Suggestion, error) {
	results, err := p.client.Suggestions(ctx, query, limit)
	if err != nil {
		return nil, err
	}

	out := make([]Suggestion, 0, len(results))
	for _, res := range results {
		out = append(out, Suggestion{
			ID:          res.ID,
			Title:       res.Title,
			MediaType:   res.MediaType,
			Year:        res.Year,
			PosterURL:   res.PosterURL,
			Translation: mapTranslationInfo(res.Translation),
		})
	}

	return out, nil
}

func (p *tmdbSuggestionProvider) Trending(ctx context.Context, window string, limit int) ([]Suggestion, error) {
	results, err := p.client.Trending(ctx, window, limit)
	if err != nil {
		return nil, err
	}

	out := make([]Suggestion, 0, len(results))
	for _, res := range results {
		out = append(out, Suggestion{
			ID:          res.ID,
			Title:       res.Title,
			MediaType:   res.MediaType,
			Year:        res.Year,
			PosterURL:   res.PosterURL,
			Translation: mapTranslationInfo(res.Translation),
		})
	}

	return out, nil
}

func (p *tmdbSuggestionProvider) TrendingByType(
	ctx context.Context,
	mediaType string,
	window string,
	limit int,
) ([]Suggestion, error) {
	results, err := p.client.TrendingByType(ctx, mediaType, window, limit)
	if err != nil {
		return nil, err
	}

	out := make([]Suggestion, 0, len(results))
	for _, res := range results {
		out = append(out, Suggestion{
			ID:          res.ID,
			Title:       res.Title,
			MediaType:   res.MediaType,
			Year:        res.Year,
			PosterURL:   res.PosterURL,
			Translation: mapTranslationInfo(res.Translation),
		})
	}

	return out, nil
}

func (p *tmdbSuggestionProvider) Popular(
	ctx context.Context,
	mediaType string,
	limit int,
) ([]Suggestion, error) {
	results, err := p.client.Popular(ctx, mediaType, limit)
	if err != nil {
		return nil, err
	}
	out := make([]Suggestion, 0, len(results))
	for _, result := range results {
		out = append(out, Suggestion{
			ID:          result.ID,
			Title:       result.Title,
			MediaType:   result.MediaType,
			Year:        result.Year,
			PosterURL:   result.PosterURL,
			Translation: mapTranslationInfo(result.Translation),
		})
		if limit > 0 && len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (p *tmdbSuggestionProvider) TopRated(
	ctx context.Context,
	mediaType string,
	limit int,
) ([]Suggestion, error) {
	results, err := p.client.TopRated(ctx, mediaType, limit)
	if err != nil {
		return nil, err
	}
	out := make([]Suggestion, 0, len(results))
	for _, result := range results {
		out = append(out, Suggestion{
			ID:          result.ID,
			Title:       result.Title,
			MediaType:   result.MediaType,
			Year:        result.Year,
			PosterURL:   result.PosterURL,
			Translation: mapTranslationInfo(result.Translation),
		})
		if limit > 0 && len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (p *tmdbSuggestionProvider) Discover(
	ctx context.Context,
	params DiscoverParams,
) ([]DiscoverItem, error) {
	results, err := p.client.Discover(ctx, tmdb.DiscoverParams{
		MediaType:         params.MediaType,
		WithGenres:        params.WithGenres,
		GenresMatchAll:    params.GenresMatchAll,
		WithoutGenres:     params.WithoutGenres,
		WithKeywords:      params.WithKeywords,
		WithKeywordGroups: params.WithKeywordGroups,
		WithoutKeywords:   params.WithoutKeywords,
		OriginalLanguage:  params.OriginalLanguage,
		WithOriginCountry: params.WithOriginCountry,
		RuntimeLTE:        params.RuntimeLTE,
		RuntimeGTE:        params.RuntimeGTE,
		ReleaseDateGTE:    params.ReleaseDateGTE,
		ReleaseDateLTE:    params.ReleaseDateLTE,
		SortBy:            params.SortBy,
		VoteCountGTE:      params.VoteCountGTE,
		VoteCountLTE:      params.VoteCountLTE,
		VoteAverageGTE:    params.VoteAverageGTE,
		WatchRegion:       params.WatchRegion,
		WatchProviders:    params.WatchProviders,
		CertificationLTE:  params.CertificationLTE,
		CertCountry:       params.CertCountry,
		WithType:          params.WithType,
		WithStatus:        params.WithStatus,
		Page:              params.Page,
		Region:            params.Region,
		WithReleaseType:   params.WithReleaseType,
		AirDateGTE:        params.AirDateGTE,
		AirDateLTE:        params.AirDateLTE,
	})
	if err != nil {
		return nil, err
	}
	out := make([]DiscoverItem, 0, len(results))
	for _, result := range results {
		mediaType := result.MediaType
		if mediaType == "" {
			mediaType = "movie"
		}
		out = append(out, DiscoverItem{
			ReleaseDate:     result.ReleaseDate,
			BackdropURL:     result.BackdropURL,
			TMDBID:          result.ID,
			Title:           result.Title,
			MediaType:       mediaType,
			Year:            result.Year,
			PosterURL:       result.PosterURL,
			Rating:          result.Rating,
			VoteCount:       result.VoteCount,
			Popularity:      result.Popularity,
			GenreIDs:        result.GenreIDs,
			Adult:           result.Adult,
			ForeignOriginal: result.ForeignOriginal,
			MachineTitle:    result.MachineTitle,
			Overview:        result.Overview,
		})
	}
	return out, nil
}

func (p *tmdbSuggestionProvider) Upcoming(
	ctx context.Context,
	mediaType string,
	limit int,
) ([]Suggestion, error) {
	results, err := p.client.Upcoming(ctx, mediaType, limit)
	if err != nil {
		return nil, err
	}
	out := make([]Suggestion, 0, len(results))
	for _, result := range results {
		out = append(out, Suggestion{
			ID:          result.ID,
			Title:       result.Title,
			MediaType:   result.MediaType,
			Year:        result.Year,
			PosterURL:   result.PosterURL,
			Translation: mapTranslationInfo(result.Translation),
		})
		if limit > 0 && len(out) >= limit {
			break
		}
	}
	return out, nil
}

func (p *tmdbSuggestionProvider) Search(ctx context.Context, query string, page int) (SearchResults, error) {
	results, err := p.client.SearchAll(ctx, query, page)
	if err != nil {
		return SearchResults{}, err
	}

	out := make([]Suggestion, 0, len(results.Results))
	for _, res := range results.Results {
		out = append(out, Suggestion{
			ID:          res.ID,
			Title:       res.Title,
			MediaType:   res.MediaType,
			Year:        res.Year,
			PosterURL:   res.PosterURL,
			Translation: mapTranslationInfo(res.Translation),
		})
	}

	return SearchResults{
		Results:      out,
		Page:         results.Page,
		TotalPages:   results.TotalPages,
		TotalResults: results.TotalResults,
	}, nil
}

func (p *tmdbSuggestionProvider) Details(ctx context.Context, id int, mediaType string) (Details, error) {
	info, err := p.client.DetailsByID(ctx, id, mediaType)
	if err != nil {
		if errors.Is(err, tmdb.ErrNotFound) {
			return Details{}, ErrNotFound
		}
		return Details{}, err
	}

	return Details{
		ID:                info.ID,
		Title:             info.Title,
		MediaType:         info.MediaType,
		Overview:          info.Overview,
		Translation:       mapTranslationInfo(info.Translation),
		Tagline:           info.Tagline,
		PosterURL:         info.PosterURL,
		BackdropURL:       info.BackdropURL,
		BackdropLargeURL:  info.BackdropLargeURL,
		Status:            info.Status,
		ReleaseDate:       info.ReleaseDate,
		FirstAirDate:      info.FirstAirDate,
		LastAirDate:       info.LastAirDate,
		NextAirDate:       info.NextAirDate,
		NextEpisode:       info.NextEpisode,
		NextEpisodeSeason: info.NextEpisodeSeason,
		NextEpisodeNumber: info.NextEpisodeNumber,
		LastEpisode:       info.LastEpisode,
		LastEpisodeSeason: info.LastEpisodeSeason,
		LastEpisodeNumber: info.LastEpisodeNumber,
		SeasonCount:       info.SeasonCount,
		Seasons:           mapSeasons(info.Seasons),
		EpisodeCount:      info.EpisodeCount,
		Runtime:           info.Runtime,
		Genres:            info.Genres,
		Networks:          info.Networks,
		VoteAverage:       info.VoteAverage,
		VoteCount:         info.VoteCount,
		Popularity:        info.Popularity,
		Homepage:          info.Homepage,
		OriginCountry:     info.OriginCountry,
		Cast:              mapCast(info.Cast),
		Directors:         mapDirectors(info.Directors),
		WatchProviders:    mapWatchAvailability(info.WatchProviders),
	}, nil
}
func (p *tmdbSuggestionProvider) UkrainianReleaseDate(ctx context.Context, id int) (string, error) {
	date, err := p.client.UkrainianReleaseDate(ctx, id)
	if errors.Is(err, tmdb.ErrNotFound) {
		return "", ErrNotFound
	}
	return date, err
}

func (p *tmdbSuggestionProvider) PendingMachineTitles(items []Suggestion) []Suggestion {
	input := make([]tmdb.Suggestion, len(items))
	for i, item := range items {
		input[i] = tmdb.Suggestion{ID: item.ID, MediaType: item.MediaType, Title: item.Title}
	}
	var out []Suggestion
	for _, item := range p.client.PendingMachineTitles(input) {
		out = append(out, Suggestion{ID: item.ID, MediaType: item.MediaType, Title: item.Title})
	}
	return out
}

func mapTranslationInfo(info *tmdb.TranslationInfo) *TranslationInfo {
	if info == nil {
		return nil
	}
	return &TranslationInfo{Fields: append([]string(nil), info.Fields...), OriginalTitle: info.OriginalTitle, TitleIsMachineTranslated: info.TitleIsMachineTranslated, OverviewIsMachineTranslated: info.OverviewIsMachineTranslated}
}
func mapSeasons(items []tmdb.SeasonInfo) []Season {
	out := make([]Season, 0, len(items))
	for _, item := range items {
		out = append(out, Season{item.SeasonNumber, item.Name, item.EpisodeCount, item.AirDate})
	}
	return out
}

func (p *tmdbSuggestionProvider) SeasonEpisodes(ctx context.Context, tvID, seasonNumber int) ([]Episode, error) {
	items, err := p.client.SeasonEpisodes(ctx, tvID, seasonNumber)
	if err != nil {
		// A season that does not exist is a definitive answer — callers rely on
		// telling it apart from a transient failure.
		if errors.Is(err, tmdb.ErrNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	out := make([]Episode, 0, len(items))
	for _, item := range items {
		out = append(out, Episode{item.EpisodeNumber, item.Name, item.Overview, item.AirDate, item.Runtime, item.StillURL, item.VoteAverage})
	}
	return out, nil
}

func mapWatchAvailability(items map[string]tmdb.WatchAvailability) map[string]WatchAvailability {
	if len(items) == 0 {
		return nil
	}
	mapProviders := func(values []tmdb.WatchProvider) []WatchProvider {
		out := make([]WatchProvider, 0, len(values))
		for _, value := range values {
			out = append(out, WatchProvider{ID: value.ID, Name: value.Name, LogoURL: value.LogoURL})
		}
		return out
	}
	out := make(map[string]WatchAvailability, len(items))
	for country, value := range items {
		out[country] = WatchAvailability{Link: value.Link, Stream: mapProviders(value.Stream), Free: mapProviders(value.Free), Rent: mapProviders(value.Rent), Buy: mapProviders(value.Buy)}
	}
	return out
}

// mapCast converts tmdb cast members to the release-level shape.
func mapCast(cast []tmdb.CastMember) []CastMember {
	if len(cast) == 0 {
		return nil
	}
	out := make([]CastMember, 0, len(cast))
	for _, member := range cast {
		out = append(out, CastMember{
			TMDBID:     member.ID,
			Name:       member.Name,
			Character:  member.Character,
			ProfileURL: member.ProfileURL,
		})
	}
	return out
}

// mapDirectors converts tmdb crew members to the release-level shape.
func mapDirectors(crew []tmdb.CrewMember) []CrewMember {
	if len(crew) == 0 {
		return nil
	}
	out := make([]CrewMember, 0, len(crew))
	for _, member := range crew {
		out = append(out, CrewMember{
			TMDBID:     member.ID,
			Name:       member.Name,
			Job:        member.Job,
			ProfileURL: member.ProfileURL,
		})
	}
	return out
}

func (p *tmdbSuggestionProvider) Recommendations(
	ctx context.Context,
	id int,
	mediaType string,
	limit int,
) ([]Suggestion, error) {
	results, err := p.client.Recommendations(ctx, id, mediaType, limit)
	if err != nil {
		return nil, err
	}

	out := make([]Suggestion, 0, len(results))
	for _, res := range results {
		out = append(out, Suggestion{
			ID:          res.ID,
			Title:       res.Title,
			MediaType:   res.MediaType,
			Year:        res.Year,
			PosterURL:   res.PosterURL,
			Translation: mapTranslationInfo(res.Translation),
		})
	}

	return out, nil
}

func (p *tmdbSuggestionProvider) SeriesSummary(ctx context.Context, id int) (SeriesSummary, error) {
	info, err := p.client.SeriesSummary(ctx, id)
	if err != nil {
		if errors.Is(err, tmdb.ErrNotFound) {
			return SeriesSummary{}, ErrNotFound
		}
		return SeriesSummary{}, err
	}
	out := SeriesSummary{Title: info.Title, PosterURL: info.PosterURL, Status: info.Status}
	for _, season := range info.Seasons {
		out.Seasons = append(out.Seasons, SeriesSeason{season.SeasonNumber, season.EpisodeCount})
	}
	mapEpisode := func(e *tmdb.SeriesEpisode) *SeriesEpisode {
		if e == nil {
			return nil
		}
		return &SeriesEpisode{e.SeasonNumber, e.EpisodeNumber, e.AirDate}
	}
	out.Last, out.Next = mapEpisode(info.Last), mapEpisode(info.Next)
	return out, nil
}
