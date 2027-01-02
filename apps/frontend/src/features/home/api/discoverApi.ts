"use client";

import { requestApi } from "../../../shared/api/http";
import type { DiscoverSuggestion } from "../utils/tastePicker";

type DiscoverPayload = {
  results: DiscoverSuggestion[];
  page: number;
  hasMore: boolean;
};

export async function fetchDiscoverResults(
  genres: string[],
  countries: string[],
  page: number,
  signal?: AbortSignal,
  { known = false } = {}
): Promise<DiscoverPayload> {
  const response = await requestApi<DiscoverPayload>({
    url: "/api/discover",
    method: "GET",
    params: {
      genres: genres.join(",") || undefined,
      countries: countries.join(",") || undefined,
      page,
      known: known ? "1" : undefined,
    },
    signal,
  });

  if (!response.ok || !response.payload) {
    throw new Error("Не вдалося завантажити добірку");
  }

  return {
    ...response.payload,
    results: response.payload.results ?? [],
    hasMore: Boolean(response.payload.results?.length && response.payload.hasMore),
  };
}
