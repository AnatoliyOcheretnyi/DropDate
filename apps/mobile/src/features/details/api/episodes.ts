import { apiRequest } from "../../../shared/api/client";
import { isApiError } from "../../../shared/api/errors";
import type { SeriesTracking } from "../../../shared/tracking";
export type EpisodeProgress = {
  seasonNumber: number;
  episodeNumber: number;
  watched: boolean;
  rating?: number;
};
export type EpisodeMeta = {
  episodeNumber: number;
  name: string;
  airDate?: string;
  runtime?: number;
  stillUrl?: string;
};
export async function getEpisodeProgress(tmdbId: number, signal?: AbortSignal) {
  const value = await apiRequest<{ items?: EpisodeProgress[] }>(
    `/episodes?tmdbId=${tmdbId}`,
    { auth: true, signal },
  );
  return value.items ?? [];
}
export async function getEpisodeMetadata(
  tmdbId: number,
  season: number,
  signal?: AbortSignal,
) {
  const value = await apiRequest<{ items?: EpisodeMeta[] }>(
    `/episodes/metadata?tmdbId=${tmdbId}&season=${season}`,
    { auth: true, signal },
  );
  return value.items ?? [];
}
export const updateEpisodeProgress = (
  tmdbId: number,
  body: Record<string, unknown>,
) =>
  apiRequest("/episodes", {
    method: "POST",
    auth: true,
    body: { tmdbId, ...body },
  });
export type TrackingWrite =
  { inProgress: boolean } | { seasonNumber: number; episodeNumber: number };
/** `null` means the backend has no tracking endpoint, so there is no panel. */
export async function getSeriesTracking(tmdbId: number, signal?: AbortSignal) {
  try {
    const value = await apiRequest<{ tracking: SeriesTracking }>(
      `/episodes/tracking?tmdbId=${tmdbId}`,
      { auth: true, signal },
    );
    return value.tracking;
  } catch (error) {
    if (isApiError(error) && error.status === 404) return null;
    throw error;
  }
}
export async function updateSeriesTracking(
  tmdbId: number,
  write: TrackingWrite,
) {
  const value = await apiRequest<{ tracking: SeriesTracking }>(
    "/episodes/tracking",
    { method: "POST", auth: true, body: { tmdbId, ...write } },
  );
  return value.tracking;
}
