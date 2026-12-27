"use client";

import { useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { copy } from "../../../shared/lib/strings";
import type { SeriesTracking } from "../../../shared/lib/tracking";
import { fetchWithAuth } from "../../../shared/state/auth";

const text = copy.tracking;

export type TrackingWrite = { inProgress: boolean } | { seasonNumber: number; episodeNumber: number };

// Under the progress key, so one invalidation covers both.
const trackingKey = (userId: string | undefined, tmdbId: number) => ["episodes", userId, tmdbId, "tracking"];

/** `null` means the backend has no tracking endpoint, so there are no tracking controls. */
export function useSeriesTracking(userId: string | undefined, tmdbId: number, enabled: boolean) {
  return useQuery({
    queryKey: trackingKey(userId, tmdbId),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`/api/episodes/tracking?tmdbId=${tmdbId}`, { signal }, userId);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(text.loadError);
      return (await response.json()).tracking as SeriesTracking;
    },
  });
}

/**
 * One writer per place, so its error shows where the action was taken. All places
 * share the mutation key: one write at a time, and `busy` is true everywhere.
 */
export function useTrackingWrite(userId: string, tmdbId: number) {
  const client = useQueryClient();
  const mutationKey = ["tracking-write", userId, tmdbId];
  const busy = useIsMutating({ mutationKey }) > 0;
  const submitted = useMutationState({ filters: { mutationKey }, select: (entry) => entry.state.submittedAt });
  const mutation = useMutation({
    mutationKey,
    // Offline must fail visibly, not queue the write for later.
    networkMode: "always",
    mutationFn: async (write: TrackingWrite) => {
      const response = await fetchWithAuth(
        "/api/episodes/tracking",
        { method: "POST", wake: "repeat", headers: { "content-type": "application/json" }, body: JSON.stringify({ tmdbId, ...write }) },
        userId,
      );
      if (!response.ok) throw new Error(text.saveError);
      return (await response.json()).tracking as SeriesTracking;
    },
    onSuccess: async (saved) => {
      // A read started before the write must not put the old state back.
      await client.cancelQueries({ queryKey: trackingKey(userId, tmdbId) });
      client.setQueryData(trackingKey(userId, tmdbId), saved);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["episodes", userId, tmdbId] }),
        client.invalidateQueries({ queryKey: ["continue-watching", userId] }),
      ]);
    },
  });

  return {
    busy,
    write: (body: TrackingWrite) => {
      // Asked at click time: `busy` is one render behind two fast clicks.
      if (!client.isMutating({ mutationKey })) mutation.mutate(body);
    },
    variables: mutation.variables,
    isPending: mutation.isPending,
    isSuccess: mutation.isSuccess,
    // A newer write from any place makes this error out of date.
    isError: mutation.isError && submitted.every((at) => at <= mutation.submittedAt),
  };
}
