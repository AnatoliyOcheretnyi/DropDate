"use client";

import { fetchGuestDates, type BulkRefreshResult } from "../api/savedApi";
import { applyGuestDates, type GuestSaveItem } from "./guestSaves";

/** The backend answers titles one by one within one request timeout. */
export const GUEST_DATES_BATCH = 10;

export const guestDateId = (
  item: Pick<GuestSaveItem, "tmdbId" | "mediaType">,
) => `tmdb:${item.tmdbId}:${item.mediaType}`;

/** Looks up one batch and writes the answers into the queue. */
export async function lookUpGuestDates(
  batch: GuestSaveItem[],
  signal?: AbortSignal,
): Promise<BulkRefreshResult[]> {
  const results = await fetchGuestDates(batch, signal);
  if (signal?.aborted) return results;
  applyGuestDates(
    batch.flatMap((item) => {
      const answer = results.find(
        (entry) => entry.clientId === guestDateId(item),
      );
      return answer
        ? [
            {
              tmdbId: item.tmdbId,
              mediaType: item.mediaType,
              info: answer.info,
              error: answer.error,
            },
          ]
        : [];
    }),
  );
  return results;
}
