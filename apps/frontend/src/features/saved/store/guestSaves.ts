"use client";

import { create } from "zustand";
import type { ListType } from "../../../shared/types/releases";

export const GUEST_SAVES_KEY = "dropdate:guest-saves:v1";
export const GUEST_SAVES_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AGE_MS = 90 * DAY_MS;
/** A title with a date outlives that date by this much. */
const AFTER_DATE_MS = 30 * DAY_MS;
/** How long an answer without a date stands before the title is looked up again. */
const DATES_FRESH_MS = 24 * 60 * 60 * 1000;

export type GuestSaveItem = {
  tmdbId: number;
  mediaType: "movie" | "tv";
  title: string;
  status: string;
  nextRelease: string;
  posterUrl?: string;
  backdropUrl?: string;
  /** Everything to replay into an account. */
  listTypes: ListType[];
  /**
   * The account a replay began for. Only that account may see or take the entry;
   * without it the entry is the guest's. One title may have one of each.
   */
  owner?: string;
  /** When the date lookup last gave a definite answer. */
  datesCheckedAt?: number;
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
const isVerdict = (list: ListType) => VERDICT_LISTS.includes(list);

export const useGuestSaves = create<{
  items: GuestSaveItem[];
  limitReached: boolean;
  storageUnavailable: boolean;
  /** Whether the queue has been read in this page. */
  isRead: boolean;
  /** Whether a guest saved something in this page load. Never stored. */
  savedHere: boolean;
}>(() => ({
  items: [],
  limitReached: false,
  storageUnavailable: false,
  isRead: false,
  savedHere: false,
}));

export const isSameTitle = (a: Partial<TitleKey>, b: Partial<TitleKey>) =>
  a.tmdbId === b.tmdbId && a.mediaType === b.mediaType;

const isSameEntry = (a: GuestSaveItem, b: GuestSaveItem) =>
  isSameTitle(a, b) && a.owner === b.owner;

/** Adds lists in click order, so that the latest verdict replaces the others. */
function mergeLists(current: ListType[], added: ListType[]) {
  return added.reduce<ListType[]>(
    (lists, next) => [
      ...lists.filter(
        (entry) =>
          entry !== next &&
          !(isVerdict(next) && isVerdict(entry)),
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
  const checked = item.datesCheckedAt;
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
    ...(typeof item.owner === "string" && item.owner && { owner: item.owner }),
    ...(typeof checked === "number" &&
      Number.isFinite(checked) &&
      checked <= Date.now() && { datesCheckedAt: checked }),
    at: item.at,
  };
}

/**
 * The version before this one had one owner for the whole queue, and marked on
 * each title what a guest chose after that (`guestLists`) and the owner's
 * verdict that the guest's one stood in for (`heldVerdict`).
 */
function splitOwned(value: unknown, owner: string): unknown[] {
  if (!value || typeof value !== "object") return [];
  const { guestLists, heldVerdict, ...item } = value as GuestSaveItem & {
    guestLists?: unknown;
    heldVerdict?: unknown;
  };
  if (!Array.isArray(item.listTypes)) return [];
  const guests = item.listTypes.filter(
    (list) => Array.isArray(guestLists) && guestLists.includes(list),
  );
  const own = item.listTypes.filter((list) => !guests.includes(list));
  const held = VERDICT_LISTS.find((list) => list === heldVerdict);
  if (held) own.push(held);
  return [
    { ...item, listTypes: own, owner },
    { ...item, listTypes: guests },
  ];
}

function parse(raw: string | null): GuestSaveItem[] {
  try {
    const stored = JSON.parse(raw ?? "null") as {
      v?: unknown;
      items?: unknown;
      owner?: unknown;
    } | null;
    if (stored?.v !== 1 || !Array.isArray(stored.items)) return [];
    const { owner } = stored;
    const values =
      typeof owner === "string" && owner
        ? stored.items.flatMap((value) => splitOwned(value, owner))
        : stored.items;
    const items: GuestSaveItem[] = [];
    for (const value of values) {
      const item = toItem(value);
      if (item && !items.some((known) => isSameEntry(known, item)))
        items.push(item);
    }
    return items;
  } catch {
    return [];
  }
}

function isKept(item: GuestSaveItem): boolean {
  if (item.at >= Date.now() - MAX_AGE_MS) return true;
  const date = parseGuestDate(item.nextRelease);
  return Boolean(date && date.getTime() + AFTER_DATE_MS >= Date.now());
}

/**
 * The queue as it is now: from storage, so that another tab is not overwritten,
 * or from memory once storage has refused us.
 */
function readQueue(): GuestSaveItem[] {
  const state = useGuestSaves.getState();
  let items = state.items;
  if (!state.storageUnavailable && typeof window !== "undefined") {
    try {
      items = parse(localStorage.getItem(GUEST_SAVES_KEY));
    } catch {
      useGuestSaves.setState({ storageUnavailable: true });
    }
  }
  return items.filter(isKept);
}

export const readGuestSaves = readQueue;

const countGuests = (items: GuestSaveItem[]) =>
  items.filter((item) => !item.owner).length;

function publish(items: GuestSaveItem[]) {
  useGuestSaves.setState((state) => ({
    items,
    isRead: true,
    limitReached:
      state.limitReached && countGuests(items) >= GUEST_SAVES_LIMIT,
  }));
}

function write(items: GuestSaveItem[]) {
  publish(items);
  try {
    if (items.length)
      localStorage.setItem(GUEST_SAVES_KEY, JSON.stringify({ v: 1, items }));
    else localStorage.removeItem(GUEST_SAVES_KEY);
    useGuestSaves.setState({ storageUnavailable: false });
  } catch {
    useGuestSaves.setState({ storageUnavailable: true });
  }
}

export function syncGuestSaves() {
  const items = readQueue();
  publish(items);
  return items;
}

/** The same title twice, the later choice on top. */
function mergeEntries(a: GuestSaveItem, b: GuestSaveItem): GuestSaveItem {
  const [older, newer] = a.at <= b.at ? [a, b] : [b, a];
  const checked = newer.datesCheckedAt ?? older.datesCheckedAt;
  return {
    ...mergeTitle(older, newer),
    listTypes: mergeLists(older.listTypes, newer.listTypes),
    ...(a.owner && { owner: a.owner }),
    ...(checked !== undefined && { datesCheckedAt: checked }),
    at: newer.at,
  };
}

/**
 * What an account may take: its own entries and the guest's, one per title.
 * Without an account, what a guest may see.
 */
export function visibleGuestSaves(
  items: GuestSaveItem[],
  userId?: string,
): GuestSaveItem[] {
  const shown: GuestSaveItem[] = [];
  for (const item of items) {
    if (item.owner && item.owner !== userId) continue;
    const index = shown.findIndex((known) => isSameTitle(known, item));
    if (index < 0) shown.push(item);
    else shown[index] = mergeEntries(shown[index], item);
  }
  return shown;
}

/** A replay has begun for this account, automatically or by its own choice. */
export function claimGuestSaves(userId: string) {
  let items = readQueue();
  for (const guest of items.filter((item) => !item.owner)) {
    const own = items.find(
      (item) => item.owner === userId && isSameTitle(item, guest),
    );
    items = own
      ? items
          .filter((item) => item !== guest)
          .map((item) => (item === own ? mergeEntries(own, guest) : item))
      : items.map((item) =>
          item === guest ? { ...guest, owner: userId } : item,
        );
  }
  if (items.length) write(items);
}

/** The lists of one title as a guest sees them now. */
export function guestListsOf(title: TitleKey): ListType[] {
  return (
    visibleGuestSaves(readQueue()).find((item) => isSameTitle(item, title))
      ?.listTypes ?? []
  );
}

type GuestTitle = Omit<
  GuestSaveItem,
  "listTypes" | "owner" | "datesCheckedAt" | "at"
>;

/** The server's rule for a date that means something. */
export function parseGuestDate(value?: string): Date | null {
  const date = value ? new Date(value) : null;
  return date && date.getUTCFullYear() >= 1900 ? date : null;
}

const isAhead = (date: Date) =>
  date.getTime() >= new Date().setUTCHours(0, 0, 0, 0);

/**
 * A card knows less than what is stored: its empty date and default status must
 * not erase a date that was looked up.
 */
function mergeTitle(stored: GuestSaveItem, next: GuestTitle): GuestTitle {
  const date = parseGuestDate(next.nextRelease);
  const storedDate = parseGuestDate(stored.nextRelease);
  const keepStored = date
    ? next.mediaType === "tv" &&
      !isAhead(date) &&
      Boolean(storedDate && isAhead(storedDate))
    : Boolean(storedDate);
  const posterUrl = next.posterUrl || stored.posterUrl;
  const backdropUrl = next.backdropUrl || stored.backdropUrl;
  return {
    tmdbId: stored.tmdbId,
    mediaType: stored.mediaType,
    title: next.title || stored.title,
    status: keepStored ? stored.status : next.status,
    nextRelease: keepStored ? stored.nextRelease : next.nextRelease,
    ...(posterUrl !== undefined && { posterUrl }),
    ...(backdropUrl !== undefined && { backdropUrl }),
  };
}

function refuse(items: GuestSaveItem[]): "full" {
  publish(items);
  useGuestSaves.setState({ limitReached: true });
  return "full";
}

const findGuest = (items: GuestSaveItem[], title: TitleKey) =>
  items.find((item) => !item.owner && isSameTitle(item, title));

/**
 * Adds lists to a guest's title. `at` is for a choice made earlier than now, so
 * that it is not taken for a fresh one. The limit is on what a guest sees.
 */
export function queueGuestSave(
  title: GuestTitle,
  listTypes: ListType[],
  at?: number,
): "queued" | "full" {
  const items = readQueue();
  const existing = findGuest(items, title);
  if (!existing && countGuests(items) >= GUEST_SAVES_LIMIT)
    return refuse(items);
  const next: GuestSaveItem = {
    ...(existing ? mergeTitle(existing, title) : title),
    listTypes: mergeLists(existing?.listTypes ?? [], listTypes),
    ...(existing?.datesCheckedAt !== undefined && {
      datesCheckedAt: existing.datesCheckedAt,
    }),
    at: at === undefined ? Date.now() : Math.max(existing?.at ?? 0, at),
  };
  write(
    existing
      ? items.map((item) => (item === existing ? next : item))
      : [...items, next],
  );
  return "queued";
}

/**
 * Sets exactly the lists a guest sees for one title; none takes it out of view.
 * What waits for an account stays where it is.
 */
export function setGuestLists(
  key: TitleKey,
  lists: ListType[],
  release?: GuestTitle,
): "queued" | "full" {
  const items = readQueue();
  const existing = findGuest(items, key);
  if (!existing) {
    return release && lists.length
      ? queueGuestSave(release, lists)
      : "queued";
  }
  const added = lists.filter((entry) => !existing.listTypes.includes(entry));
  const removed = existing.listTypes.filter((entry) => !lists.includes(entry));
  const all = mergeLists(
    existing.listTypes.filter((entry) => !removed.includes(entry)),
    added,
  );
  // A removal alone changes nothing else about the title.
  const title =
    release && (added.length || !removed.length)
      ? mergeTitle(existing, release)
      : {};
  const next: GuestSaveItem = {
    ...existing,
    ...title,
    listTypes: all,
    at: added.length ? Date.now() : existing.at,
  };
  write(
    all.length
      ? items.map((item) => (item === existing ? next : item))
      : items.filter((item) => item !== existing),
  );
  return "queued";
}

/**
 * Drops the matching lists of one title from the entries of these owners
 * (`undefined` is the guest), and an entry once none are left.
 */
export function removeGuestLists(
  title: TitleKey,
  owners: (string | undefined)[],
  matches: (listType: ListType) => boolean = () => true,
) {
  let changed = false;
  const items = readQueue().flatMap((item) => {
    if (
      !isSameTitle(item, title) ||
      !owners.includes(item.owner) ||
      !item.listTypes.some(matches)
    )
      return [item];
    changed = true;
    const listTypes = item.listTypes.filter((entry) => !matches(entry));
    return listTypes.length ? [{ ...item, listTypes }] : [];
  });
  if (changed) write(items);
}

/** Titles on show that have no date and no recent answer about one. */
export function undatedGuestSaves(): GuestSaveItem[] {
  const stale = Date.now() - DATES_FRESH_MS;
  return visibleGuestSaves(readQueue()).filter(
    (item) =>
      !parseGuestDate(item.nextRelease) &&
      !(item.datesCheckedAt !== undefined && item.datesCheckedAt > stale),
  );
}

type GuestDateAnswer = TitleKey & {
  info?: {
    nextRelease?: string;
    status?: string;
    posterUrl?: string;
    backdropUrl?: string;
  };
  error?: string;
};

function withAnswer(
  item: GuestSaveItem,
  { info, error }: GuestDateAnswer,
): GuestSaveItem {
  // Only a real answer counts; a failed lookup says nothing about the title.
  if (error ? error !== "not found" : !info) return item;
  const next = { ...item, datesCheckedAt: Date.now() };
  if (error || !info) return next;
  const date = parseGuestDate(info.nextRelease);
  if (date && (item.mediaType === "movie" || isAhead(date))) {
    next.nextRelease = info.nextRelease!;
    next.status = isAhead(date) ? "upcoming" : "released";
  } else if (item.mediaType === "tv" && info.status) {
    // An aired episode is not a release, but it can end a waiting status.
    const stored = parseGuestDate(item.nextRelease);
    if (item.status === "upcoming" && !(stored && isAhead(stored)))
      next.status = info.status;
  }
  if (!next.posterUrl && info.posterUrl) next.posterUrl = info.posterUrl;
  if (!next.backdropUrl && info.backdropUrl)
    next.backdropUrl = info.backdropUrl;
  return next;
}

/** Writes looked-up dates into titles that are still queued. */
export function applyGuestDates(answers: GuestDateAnswer[]) {
  let changed = false;
  const next = readQueue().map((item) => {
    const answer = answers.find((entry) => isSameTitle(entry, item));
    if (!answer) return item;
    const updated = withAnswer(item, answer);
    if (updated !== item) changed = true;
    return updated;
  });
  if (changed) write(next);
}

/** «Прибрати»: what the person was shown. Another account's entries stay. */
export function clearGuestSaves(userId?: string) {
  write(readQueue().filter((item) => item.owner && item.owner !== userId));
  useGuestSaves.setState({ limitReached: false });
}

export function dismissGuestLimit() {
  useGuestSaves.setState({ limitReached: false });
}
