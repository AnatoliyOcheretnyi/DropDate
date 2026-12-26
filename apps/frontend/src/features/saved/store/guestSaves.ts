"use client";

import { create } from "zustand";
import type { ListType } from "../../../shared/types/releases";

export const GUEST_SAVES_KEY = "dropdate:guest-saves:v1";
export const GUEST_SAVES_LIMIT = 20;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type GuestSaveItem = {
  tmdbId: number;
  mediaType: "movie" | "tv";
  title: string;
  status: string;
  nextRelease: string;
  posterUrl?: string;
  backdropUrl?: string;
  listTypes: ListType[];
  at: number;
};

type TitleKey = Pick<GuestSaveItem, "tmdbId" | "mediaType">;

const LIST_TYPES: ListType[] = [
  "follow",
  "watchlist",
  "favorite",
  "liked",
  "watched",
  "disliked",
];
export const VERDICT_LISTS: ListType[] = [
  "favorite",
  "liked",
  "watched",
  "disliked",
];

export const useGuestSaves = create<{
  items: GuestSaveItem[];
  limitReached: boolean;
  storageUnavailable: boolean;
}>(() => ({ items: [], limitReached: false, storageUnavailable: false }));

export const isSameTitle = (a: Partial<TitleKey>, b: Partial<TitleKey>) =>
  a.tmdbId === b.tmdbId && a.mediaType === b.mediaType;

/** Adds lists in click order, so that the latest verdict replaces the others. */
function mergeLists(current: ListType[], added: ListType[]) {
  return added.reduce<ListType[]>(
    (lists, next) => [
      ...lists.filter(
        (entry) =>
          entry !== next &&
          !(VERDICT_LISTS.includes(next) && VERDICT_LISTS.includes(entry)),
      ),
      next,
    ],
    current,
  );
}

function toItem(value: unknown): GuestSaveItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as GuestSaveItem;
  if (
    !Number.isSafeInteger(item.tmdbId) ||
    item.tmdbId <= 0 ||
    (item.mediaType !== "movie" && item.mediaType !== "tv") ||
    typeof item.title !== "string" ||
    typeof item.status !== "string" ||
    typeof item.nextRelease !== "string" ||
    !Number.isFinite(item.at) ||
    !Array.isArray(item.listTypes)
  )
    return null;
  const listTypes = mergeLists(
    [],
    item.listTypes.filter((entry) => LIST_TYPES.includes(entry)),
  );
  if (!listTypes.length) return null;
  return {
    tmdbId: item.tmdbId,
    mediaType: item.mediaType,
    title: item.title,
    status: item.status,
    nextRelease: item.nextRelease,
    ...(typeof item.posterUrl === "string" && { posterUrl: item.posterUrl }),
    ...(typeof item.backdropUrl === "string" && {
      backdropUrl: item.backdropUrl,
    }),
    listTypes,
    at: item.at,
  };
}

function parse(raw: string | null): GuestSaveItem[] {
  try {
    const stored = JSON.parse(raw ?? "null") as {
      v?: unknown;
      items?: unknown;
    } | null;
    if (stored?.v !== 1 || !Array.isArray(stored.items)) return [];
    const items: GuestSaveItem[] = [];
    for (const value of stored.items) {
      const item = toItem(value);
      if (item && !items.some((known) => isSameTitle(known, item)))
        items.push(item);
    }
    return items;
  } catch {
    return [];
  }
}

/**
 * The queue as it is now: from storage, so that another tab is not overwritten,
 * or from memory once storage has refused us.
 */
export function readGuestSaves(): GuestSaveItem[] {
  const state = useGuestSaves.getState();
  let items = state.items;
  if (!state.storageUnavailable && typeof window !== "undefined") {
    try {
      items = parse(localStorage.getItem(GUEST_SAVES_KEY));
    } catch {
      useGuestSaves.setState({ storageUnavailable: true });
    }
  }
  const oldest = Date.now() - MAX_AGE_MS;
  return items
    .filter((item) => item.at >= oldest)
    .slice(0, GUEST_SAVES_LIMIT);
}

function publish(items: GuestSaveItem[]) {
  useGuestSaves.setState((state) => ({
    items,
    limitReached: state.limitReached && items.length >= GUEST_SAVES_LIMIT,
  }));
}

function write(items: GuestSaveItem[]) {
  publish(items);
  try {
    if (items.length)
      localStorage.setItem(
        GUEST_SAVES_KEY,
        JSON.stringify({ v: 1, items }),
      );
    else localStorage.removeItem(GUEST_SAVES_KEY);
    useGuestSaves.setState({ storageUnavailable: false });
  } catch {
    useGuestSaves.setState({ storageUnavailable: true });
  }
}

export function syncGuestSaves() {
  const items = readGuestSaves();
  publish(items);
  return items;
}

export function queueGuestSave(
  title: Omit<GuestSaveItem, "listTypes" | "at">,
  listTypes: ListType[],
): "queued" | "full" {
  const items = readGuestSaves();
  const existing = items.find((item) => isSameTitle(item, title));
  if (!existing && items.length >= GUEST_SAVES_LIMIT) {
    publish(items);
    useGuestSaves.setState({ limitReached: true });
    return "full";
  }
  const next: GuestSaveItem = {
    ...title,
    listTypes: mergeLists(existing?.listTypes ?? [], listTypes),
    at: Date.now(),
  };
  write(
    existing
      ? items.map((item) => (item === existing ? next : item))
      : [...items, next],
  );
  return "queued";
}

/** Drops the matching lists of one title, and the title once none are left. */
export function removeGuestLists(
  title: TitleKey,
  matches: (listType: ListType) => boolean = () => true,
) {
  const items = readGuestSaves();
  const existing = items.find((item) => isSameTitle(item, title));
  if (!existing?.listTypes.some(matches)) return;
  const listTypes = existing.listTypes.filter((entry) => !matches(entry));
  write(
    listTypes.length
      ? items.map((item) =>
          item === existing ? { ...item, listTypes } : item,
        )
      : items.filter((item) => item !== existing),
  );
}

export function clearGuestSaves() {
  write([]);
  useGuestSaves.setState({ limitReached: false });
}

export function dismissGuestLimit() {
  useGuestSaves.setState({ limitReached: false });
}
