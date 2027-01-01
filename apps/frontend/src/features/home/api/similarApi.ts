"use client";

import { requestApi } from "../../../shared/api/http";
import type { Suggestion } from "../../../shared/lib/release";

export async function fetchSimilarTitles(
  title: { tmdbId: number; mediaType: "movie" | "tv" },
  signal?: AbortSignal,
): Promise<Suggestion[]> {
  const response = await requestApi<{ items?: Suggestion[] | null }>({
    url: "/api/recommendations/similar",
    method: "GET",
    params: { tmdbId: title.tmdbId, mediaType: title.mediaType },
    signal,
  });

  // `null` is the backend's empty list; no field at all is not an answer.
  if (!response.ok || !response.payload || !("items" in response.payload)) {
    throw new Error("Не вдалося завантажити поради");
  }

  return (response.payload.items ?? []).filter(
    (item) =>
      Number.isSafeInteger(item.id) &&
      Boolean(item.title) &&
      (item.mediaType === "movie" || item.mediaType === "tv"),
  );
}
