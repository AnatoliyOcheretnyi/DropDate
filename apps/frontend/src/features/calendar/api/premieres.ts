import { backendFetch } from "../../../shared/api/backendFetch";
import { addDays, parseLocalDay, toDateKey } from "../utils/localDay";

export type Premiere = {
  id: number;
  mediaType: "movie" | "tv";
  title: string;
  releaseDate: string;
  posterUrl?: string;
  backdropUrl?: string;
  /** Only for a new season, from the second on. */
  season?: number;
};

export type Premieres = {
  items: Premiere[];
  /** Something is missing from the list, so it must not pass for a whole one. */
  partial: boolean;
  /** An older server has no premieres at all. */
  unavailable: boolean;
};

const isPremiere = (item: Premiere | null | undefined) =>
  Boolean(
    item &&
      item.id &&
      item.title &&
      (item.mediaType === "movie" || item.mediaType === "tv") &&
      parseLocalDay(item.releaseDate),
  );

export async function fetchPremieres(
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<Premieres> {
  const response = await backendFetch(
    `/api/premieres?from=${from}&to=${to}&type=all`,
    { signal },
  );
  if (response.status === 404) {
    return { items: [], partial: false, unavailable: true };
  }
  const payload = (await response.json().catch(() => null)) as {
    items?: Premiere[];
    partial?: boolean;
  } | null;
  if (!response.ok || !Array.isArray(payload?.items)) {
    throw new Error("Failed to load premieres");
  }
  const items = payload.items.filter(isPremiere);
  return {
    items,
    partial: Boolean(payload.partial) || items.length < payload.items.length,
    unavailable: false,
  };
}

// The server answers only for dates from 60 days back to 370 days ahead of its
// UTC day; one day is kept back on each side for the reader's time zone.
const DAYS_BACK = 59;
const DAYS_AHEAD = 369;

export type PremiereRange = { from: string; to: string; clipped: boolean };

/** The part of a period that may be asked for, or null if none of it may. */
export function premiereRange(
  start: Date,
  end: Date,
  today: Date,
): PremiereRange | null {
  const first = toDateKey(addDays(today, -DAYS_BACK));
  const last = toDateKey(addDays(today, DAYS_AHEAD));
  const from = toDateKey(start);
  const to = toDateKey(end);
  if (to < first || from > last) return null;
  return {
    from: from < first ? first : from,
    to: to > last ? last : to,
    clipped: from < first || to > last,
  };
}
