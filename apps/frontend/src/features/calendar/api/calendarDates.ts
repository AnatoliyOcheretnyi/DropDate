import { requestApi } from "../../../shared/api/http";
import type { SavedRelease } from "../../../shared/types/releases";

type BulkDatesResponse = {
  results?: { clientId: string; info?: { nextRelease?: string } }[];
};

/**
 * Asks for the next release of saved titles by their TMDB id, so that a film
 * with the same name cannot lend its date. Returns dates by saved item id.
 */
export async function fetchCalendarDates(
  items: SavedRelease[],
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  const response = await requestApi<BulkDatesResponse>({
    url: "/api/bulk-refresh",
    wake: "repeat",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    data: {
      items: items.map((item) => ({
        clientId: item.id,
        title: item.title,
        tmdbId: item.tmdbId,
        mediaType: item.mediaType || (item.type === "movie" ? "movie" : "tv"),
      })),
    },
    signal,
  });
  if (!response.ok) {
    throw new Error("Failed to load release dates");
  }
  const dates: Record<string, string> = {};
  for (const result of response.payload?.results ?? []) {
    if (result.info?.nextRelease) {
      dates[result.clientId] = result.info.nextRelease;
    }
  }
  return dates;
}
