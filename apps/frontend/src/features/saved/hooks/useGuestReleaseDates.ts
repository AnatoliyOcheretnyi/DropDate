"use client";

import { useEffect } from "react";
import { useAuth } from "../../../shared/state/auth";
import { undatedGuestSaves, useGuestSaves } from "../store/guestSaves";
import {
  GUEST_DATES_BATCH,
  guestDateId,
  lookUpGuestDates,
} from "../store/guestDates";

/**
 * Cards save without a date. For an account the server fills it in; for a guest
 * this does, quietly: a title it cannot answer for waits for the next page load.
 */
export function useGuestReleaseDates() {
  const { user, isLoading } = useAuth();
  const isRead = useGuestSaves((state) => state.isRead);
  const enabled = !isLoading && !user && isRead;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const unanswered = new Set<string>();
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      while (!controller.signal.aborted) {
        const batch = undatedGuestSaves()
          .filter((item) => !unanswered.has(guestDateId(item)))
          .slice(0, GUEST_DATES_BATCH);
        if (!batch.length) break;
        try {
          const results = await lookUpGuestDates(batch, controller.signal);
          for (const item of batch) {
            const id = guestDateId(item);
            const answer = results.find((entry) => entry.clientId === id);
            if (!answer?.info && answer?.error !== "not found")
              unanswered.add(id);
          }
        } catch {
          batch.forEach((item) => unanswered.add(guestDateId(item)));
        }
      }
      running = false;
    };
    void run();
    const unsubscribe = useGuestSaves.subscribe((state, previous) => {
      // Later: a save is published before it reaches storage.
      if (state.items !== previous.items) queueMicrotask(() => void run());
    });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [enabled]);
}
