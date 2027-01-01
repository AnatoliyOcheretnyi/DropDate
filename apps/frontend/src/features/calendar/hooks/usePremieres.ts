"use client";

import { useQuery } from "@tanstack/react-query";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { fetchPremieres, type PremiereRange } from "../api/premieres";

export type PremieresState =
  | "loading"
  | "ready"
  | "error"
  | "unavailable"
  | "outside";

export function usePremieres(range: PremiereRange | null, enabled: boolean) {
  const query = useQuery({
    queryKey: webQueryKeys.premieres(range?.from ?? "", range?.to ?? ""),
    enabled: enabled && range !== null,
    queryFn: ({ signal }) => fetchPremieres(range!.from, range!.to, signal),
    staleTime: (current) => (current.state.data?.partial ? 0 : 1000 * 60 * 5),
    // The backend limits how often it may be asked; the person retries.
    retry: false,
  });

  const { data } = query;
  let state: PremieresState = "loading";
  if (!range) state = "outside";
  else if (data) state = data.unavailable ? "unavailable" : "ready";
  // Stays "error" while a retry is on its way, so its button is not removed.
  else if (query.errorUpdateCount > 0) state = "error";

  return {
    state,
    items: data?.items,
    partial: data?.partial ?? false,
    clipped: range?.clipped ?? false,
    isFetching: query.isFetching,
    retry: async () => (await query.refetch()).isSuccess,
  };
}
