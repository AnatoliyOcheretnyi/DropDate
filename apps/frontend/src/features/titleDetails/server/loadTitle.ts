import "server-only";

import { cache } from "react";
import type { Details } from "../../../shared/lib/release";

const DEFAULT_BACKEND_URL = "http://localhost:8080";
const TIMEOUT_MS = 3_000;
const REVALIDATE_SECONDS = 6 * 60 * 60;

export type TitleResult =
  | { kind: "ok"; details: Details }
  | { kind: "notFound" }
  | { kind: "unavailable" };

// cache() makes metadata and page share one request: a fetch with a signal
// may not be deduplicated by Next itself.
export const loadTitle = cache(
  async (mediaType: Details["mediaType"], id: number): Promise<TitleResult> => {
    try {
      const url = new URL("/details", process.env.BACKEND_URL || DEFAULT_BACKEND_URL);
      url.searchParams.set("tmdbId", String(id));
      url.searchParams.set("mediaType", mediaType);

      // Only a 200 is stored, so a failure is asked again on the next visit.
      const response = await fetch(url, {
        headers: { accept: "application/json" },
        next: { revalidate: REVALIDATE_SECONDS },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 404) return { kind: "notFound" };
      if (response.status !== 200) return { kind: "unavailable" };

      const payload = (await response.json()) as { details?: Details } | null;
      const details = payload?.details;
      if (typeof details?.title !== "string" || !details.title.trim()) {
        return { kind: "unavailable" };
      }
      return { kind: "ok", details };
    } catch {
      return { kind: "unavailable" };
    }
  }
);
