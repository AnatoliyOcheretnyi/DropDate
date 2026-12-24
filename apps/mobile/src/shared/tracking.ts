import type { QueryClient } from "@tanstack/react-query";

import type { SeriesTracking } from "../../../../libs/shared/src/tracking";
import { queryKeys } from "./api/queryKeys";

export type {
  Availability,
  ContinueItem,
  SeriesTracking,
} from "../../../../libs/shared/src/tracking";
export {
  canMarkEpisode,
  episodeNote,
  formatAirDate,
  isSamePosition,
} from "../../../../libs/shared/src/tracking";

/** Every episode, season, status and position write ends here. */
export const invalidateSeries = (
  client: QueryClient,
  userId: string | undefined,
  tmdbId: number,
) =>
  Promise.all(
    [
      queryKeys.episodeProgress(userId, tmdbId),
      queryKeys.seriesTracking(userId, tmdbId),
      queryKeys.continueWatching(userId),
    ].map((queryKey) => client.invalidateQueries({ queryKey, exact: true })),
  );

type Season = { seasonNumber: number; name?: string; episodeCount: number };
type Draft = { season: number; episode: number };

/** What the season and episode pickers offer and have selected. */
export function pickerState(
  tracking: Pick<SeriesTracking, "seasonNumber" | "episodeNumber">,
  seasons: Season[],
  draft: Draft | null,
) {
  const { seasonNumber, episodeNumber } = tracking;
  const first =
    seasons.find((s) => s.seasonNumber > 0 && s.episodeCount > 0)
      ?.seasonNumber ?? 1;
  const selected = draft ?? {
    season: seasonNumber ?? first,
    episode: episodeNumber ?? 1,
  };
  // The current position can lie outside the listed seasons (an episode not
  // announced yet), so it is offered too: the pickers must show what is saved.
  const options: Season[] = seasons.filter(
    (s) => s.episodeCount > 0 || s.seasonNumber === seasonNumber,
  );
  if (
    seasonNumber !== undefined &&
    episodeNumber !== undefined &&
    !options.some((s) => s.seasonNumber === seasonNumber)
  )
    options.push({ seasonNumber, episodeCount: episodeNumber });
  const episodeCount = Math.max(
    options.find((s) => s.seasonNumber === selected.season)?.episodeCount ?? 1,
    selected.season === seasonNumber ? (episodeNumber ?? 1) : 1,
  );
  return { selected, options, episodeCount };
}
