"use client";

import { create } from "zustand";

/** What a guest pressed in «Обери три улюблені», kept in this browser. */
export const TASTE_PICKS_KEY = "dropdate:taste-picks:v1";
export const TASTE_PICKS_LIMIT = 3;
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

export type TastePick = {
  tmdbId: number;
  mediaType: "movie" | "tv";
  title: string;
  posterUrl?: string;
  year?: string;
  at: number;
};

/**
 * "queued": the picks are in the guest queue, no account has taken them yet.
 * "sent": a replay into this account has begun.
 * `stale`: a queued pick was old, so the queue waits for a yes however fresh
 * the saves around it are.
 */
export type TasteTransfer = {
  state: "queued" | "sent";
  userId?: string;
  stale?: boolean;
  at: number;
};

type Stored = { items: TastePick[]; transfer?: TasteTransfer };

export const useTastePicks = create<
  Stored & { storageUnavailable: boolean; isRead: boolean }
>(() => ({ items: [], storageUnavailable: false, isRead: false }));

export const tasteKey = (title: { tmdbId: number; mediaType: string }) =>
  `${title.mediaType}:${title.tmdbId}`;

function toPick(value: unknown): TastePick | null {
  if (!value || typeof value !== "object") return null;
  const item = value as TastePick;
  if (
    !Number.isSafeInteger(item.tmdbId) ||
    item.tmdbId <= 0 ||
    (item.mediaType !== "movie" && item.mediaType !== "tv") ||
    typeof item.title !== "string" ||
    !Number.isFinite(item.at)
  )
    return null;
  return {
    tmdbId: item.tmdbId,
    mediaType: item.mediaType,
    title: item.title,
    ...(typeof item.posterUrl === "string" && { posterUrl: item.posterUrl }),
    ...(typeof item.year === "string" && { year: item.year }),
    at: item.at,
  };
}

function toTransfer(value: unknown): TasteTransfer | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { state, userId, stale, at } = value as TasteTransfer;
  if ((state !== "queued" && state !== "sent") || !Number.isFinite(at))
    return undefined;
  return {
    state,
    ...(typeof userId === "string" && { userId }),
    ...(stale === true && { stale }),
    at,
  };
}

function parse(raw: string | null): Stored {
  try {
    const stored = JSON.parse(raw ?? "null") as {
      v?: unknown;
      items?: unknown;
      transfer?: unknown;
    } | null;
    if (stored?.v !== 1 || !Array.isArray(stored.items)) return { items: [] };
    const items: TastePick[] = [];
    for (const value of stored.items) {
      const pick = toPick(value);
      if (pick && !items.some((known) => tasteKey(known) === tasteKey(pick)))
        items.push(pick);
    }
    return { items, transfer: toTransfer(stored.transfer) };
  } catch {
    return { items: [] };
  }
}

/** From storage, so that another tab is not overwritten; else from memory. */
function read(): Stored {
  const state = useTastePicks.getState();
  let stored: Stored = { items: state.items, transfer: state.transfer };
  if (!state.storageUnavailable && typeof window !== "undefined") {
    try {
      stored = parse(localStorage.getItem(TASTE_PICKS_KEY));
    } catch {
      useTastePicks.setState({ storageUnavailable: true });
    }
  }
  const oldest = Date.now() - MAX_AGE_MS;
  return {
    items: stored.items
      .filter((item) => item.at >= oldest)
      .slice(0, TASTE_PICKS_LIMIT),
    transfer:
      stored.transfer && stored.transfer.at >= oldest
        ? stored.transfer
        : undefined,
  };
}

function write({ items, transfer }: Stored) {
  useTastePicks.setState({ items, transfer, isRead: true });
  try {
    if (items.length || transfer)
      localStorage.setItem(
        TASTE_PICKS_KEY,
        JSON.stringify({ v: 1, items, transfer }),
      );
    else localStorage.removeItem(TASTE_PICKS_KEY);
    useTastePicks.setState({ storageUnavailable: false });
  } catch {
    useTastePicks.setState({ storageUnavailable: true });
  }
}

export const readTastePicks = () => read().items;
export const readTasteTransfer = () => read().transfer;

export function syncTastePicks() {
  const { items, transfer } = read();
  useTastePicks.setState({ items, transfer, isRead: true });
}

/** Picks or takes back one title; a fourth one is not taken. */
export function toggleTastePick(title: Omit<TastePick, "at">) {
  const stored = read();
  const key = tasteKey(title);
  const rest = stored.items.filter((item) => tasteKey(item) !== key);
  if (rest.length < stored.items.length)
    write({ ...stored, items: rest });
  else if (stored.items.length < TASTE_PICKS_LIMIT)
    write({ ...stored, items: [...stored.items, { ...title, at: Date.now() }] });
  else write(stored);
}

/** Takes the moved picks out, so that they go into an account once. */
export function markTasteMoved(moved: TastePick[], stale: boolean) {
  const stored = read();
  const keys = new Set(moved.map(tasteKey));
  write({
    items: stored.items.filter((item) => !keys.has(tasteKey(item))),
    transfer: {
      state: "queued",
      // Still unanswered from before: it keeps waiting.
      ...((stale || stored.transfer?.stale) && { stale: true }),
      at: Date.now(),
    },
  });
}

export function claimTasteTransfer(userId: string) {
  const stored = read();
  if (stored.transfer?.state !== "queued") return;
  write({ ...stored, transfer: { state: "sent", userId, at: Date.now() } });
}

export function clearTasteTransfer() {
  const stored = read();
  if (stored.transfer) write({ items: stored.items });
}

export function clearTastePicks() {
  write({ items: [] });
}
