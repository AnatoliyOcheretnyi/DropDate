/**
 * The list this browser may show without a network: title, date and poster of
 * the last known list of the signed-in person, or of the guest queue. The key is
 * removed when the session ends. See docs/service-worker.md.
 */
import {
  parseGuestDate,
  readGuestOwner,
  readGuestSaves,
  visibleGuestSaves,
} from "../../features/saved/store/guestSaves";
import type { SavedRelease } from "../types/releases";
import tmdbImageLoader from "./tmdbImageLoader";

/** False switches the whole offline mode off; keep it equal to public/sw.js. */
export const SERVICE_WORKER_ENABLED: boolean = true;

export const OFFLINE_LIST_KEY = "dropdate:offline-list:v1";
export const OFFLINE_LIST_EVENT = "dd:offline-list";
export const OFFLINE_POSTERS_CACHE = "dd-posters-v1";
export const OFFLINE_ITEMS_LIMIT = 200;
export const OFFLINE_POSTERS_LIMIT = 50;

export type OfflineItem = { title: string; date: string; posterUrl?: string };

type Stored = { v: 1; userId: string; items: OfflineItem[] | null };

type Candidate = {
  title: string;
  nextRelease?: string;
  posterUrl?: string;
  listTypes?: string[];
  added: number;
};

const toItem = (title: string, date: string, posterUrl: unknown): OfflineItem => ({
  title,
  date,
  ...(typeof posterUrl === "string" && posterUrl && { posterUrl }),
});

/** Coming releases first, the nearest on top; then the rest, the newest on top. */
function arrange(candidates: Candidate[]): OfflineItem[] {
  const today = new Date().setUTCHours(0, 0, 0, 0);
  return candidates
    .filter(
      ({ listTypes }) =>
        // Nobody wants to be shown what they only marked as disliked.
        !listTypes?.length || listTypes.some((list) => list !== "disliked"),
    )
    .map((entry) => ({
      entry,
      time: parseGuestDate(entry.nextRelease)?.getTime() ?? null,
    }))
    .sort((a, b) => {
      const aComing = a.time !== null && a.time >= today;
      const bComing = b.time !== null && b.time >= today;
      if (aComing !== bComing) return aComing ? -1 : 1;
      if (aComing) return a.time! - b.time!;
      return (
        (b.time ?? -Infinity) - (a.time ?? -Infinity) ||
        b.entry.added - a.entry.added
      );
    })
    .slice(0, OFFLINE_ITEMS_LIMIT)
    .map(({ entry, time }) =>
      toItem(
        entry.title,
        time === null ? "" : entry.nextRelease!,
        entry.posterUrl,
      ),
    );
}

function parse(raw: string | null): Stored | null {
  try {
    const stored = JSON.parse(raw ?? "null") as Partial<Stored> | null;
    if (stored?.v !== 1 || typeof stored.userId !== "string") return null;
    const items = Array.isArray(stored.items)
      ? stored.items.flatMap((item) =>
          item && typeof item.title === "string"
            ? [
                toItem(
                  item.title,
                  typeof item.date === "string" ? item.date : "",
                  item.posterUrl,
                ),
              ]
            : [],
        )
      : null;
    return { v: 1, userId: stored.userId, items };
  } catch {
    return null;
  }
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(OFFLINE_LIST_KEY);
  } catch {
    return null;
  }
}

const announce = () => window.dispatchEvent(new Event(OFFLINE_LIST_EVENT));

/** An account is signed in here: anyone else's list must go. */
export function setOfflineOwner(userId: string) {
  if (!SERVICE_WORKER_ENABLED || typeof window === "undefined") return;
  if (parse(readRaw())?.userId === userId) return;
  const next: Stored = { v: 1, userId, items: null };
  try {
    localStorage.setItem(OFFLINE_LIST_KEY, JSON.stringify(next));
  } catch {
    // No room for the new owner: still do not keep the previous one's list.
    try {
      localStorage.removeItem(OFFLINE_LIST_KEY);
    } catch {
      return;
    }
  }
  announce();
}

/** Only for the owner on record, so that a tab left behind cannot bring a list back. */
export function writeOfflineList(userId: string, saved: SavedRelease[]) {
  if (!SERVICE_WORKER_ENABLED || typeof window === "undefined") return;
  const raw = readRaw();
  if (parse(raw)?.userId !== userId) return;
  const next: Stored = {
    v: 1,
    userId,
    items: arrange(
      saved.map((item) => ({
        title: item.title,
        nextRelease: item.nextRelease,
        posterUrl: item.posterUrl,
        listTypes: item.listTypes,
        added: Date.parse(item.createdAt ?? "") || 0,
      })),
    ),
  };
  const serialized = JSON.stringify(next);
  if (serialized === raw) return;
  try {
    localStorage.setItem(OFFLINE_LIST_KEY, serialized);
  } catch {
    return;
  }
  announce();
}

/** The session has ended: the account's list and its posters leave the device. */
export function clearOfflineList() {
  if (typeof window === "undefined" || readRaw() === null) return;
  try {
    localStorage.removeItem(OFFLINE_LIST_KEY);
  } catch {
    return;
  }
  announce();
  if (typeof caches === "undefined") return;
  // Announced again afterwards, so that a guest's posters are fetched anew.
  void caches
    .delete(OFFLINE_POSTERS_CACHE)
    .catch(() => false)
    .then(announce);
}

export function readOfflineList(): OfflineItem[] {
  if (typeof window === "undefined") return [];
  const items = parse(readRaw())?.items;
  if (items) return items;
  return arrange(
    visibleGuestSaves(readGuestSaves(), readGuestOwner()).map((item) => ({
      title: item.title,
      nextRelease: item.nextRelease,
      posterUrl: item.posterUrl,
      listTypes: item.listTypes,
      added: item.at,
    })),
  );
}

/** The one poster size the offline page shows, and so the one that is cached. */
export const offlinePosterUrl = (posterUrl: string) =>
  tmdbImageLoader({ src: posterUrl, width: 185 });

export const offlinePosterUrls = () =>
  readOfflineList()
    .slice(0, OFFLINE_POSTERS_LIMIT)
    .flatMap(({ posterUrl }) =>
      posterUrl?.startsWith("https://image.tmdb.org/t/p/")
        ? [offlinePosterUrl(posterUrl)]
        : [],
    );
