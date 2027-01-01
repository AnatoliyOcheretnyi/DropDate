"use client";

import { create } from "zustand";
import type { ListType } from "../../../shared/types/releases";

export const GUEST_SAVES_KEY = "dropdate:guest-saves:v1";
export const GUEST_SAVES_LIMIT = 50;
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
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
  /** Lists chosen by a guest after the queue got an owner. */
  guestLists?: ListType[];
  /**
   * The owner's verdict while a guest's choice stands in for it: taking that
   * choice back must not lose what the owner's replay was to send.
   */
  heldVerdict?: ListType;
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
  /** The account a replay of this queue began for. */
  owner?: string;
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
  const guestLists = Array.isArray(item.guestLists)
    ? listTypes.filter((entry) => item.guestLists!.includes(entry))
    : [];
  // Held while it is not in the lists, or the guest has chosen the same one.
  const held = VERDICT_LISTS.find(
    (entry) =>
      entry === item.heldVerdict &&
      (!listTypes.includes(entry) || guestLists.includes(entry)),
  );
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
    ...(guestLists.length && { guestLists }),
    ...(held && { heldVerdict: held }),
    ...(typeof checked === "number" &&
      Number.isFinite(checked) &&
      checked <= Date.now() && { datesCheckedAt: checked }),
    at: item.at,
  };
}

type Queue = { items: GuestSaveItem[]; owner?: string };

function parse(raw: string | null): Queue {
  try {
    const stored = JSON.parse(raw ?? "null") as {
      v?: unknown;
      items?: unknown;
      owner?: unknown;
    } | null;
    if (stored?.v !== 1 || !Array.isArray(stored.items)) return { items: [] };
    const items: GuestSaveItem[] = [];
    for (const value of stored.items) {
      const item = toItem(value);
      if (item && !items.some((known) => isSameTitle(known, item)))
        items.push(item);
    }
    const { owner } = stored;
    return {
      items,
      ...(typeof owner === "string" && owner && { owner }),
    };
  } catch {
    return { items: [] };
  }
}

/**
 * The queue as it is now: from storage, so that another tab is not overwritten,
 * or from memory once storage has refused us.
 */
function readQueue(): Queue {
  const state = useGuestSaves.getState();
  let queue: Queue = { items: state.items, owner: state.owner };
  if (!state.storageUnavailable && typeof window !== "undefined") {
    try {
      queue = parse(localStorage.getItem(GUEST_SAVES_KEY));
    } catch {
      useGuestSaves.setState({ storageUnavailable: true });
    }
  }
  const oldest = Date.now() - MAX_AGE_MS;
  const items = queue.items
    .filter((item) => item.at >= oldest)
    .slice(0, GUEST_SAVES_LIMIT);
  // An empty queue is nobody's. A save added to a queue that is not empty stays
  // with its owner: at worst the next account is asked, never given it unasked.
  return { items, owner: items.length ? queue.owner : undefined };
}

export const readGuestSaves = () => readQueue().items;
export const readGuestOwner = () => readQueue().owner;

function publish({ items, owner }: Queue) {
  useGuestSaves.setState((state) => ({
    items,
    owner,
    isRead: true,
    limitReached: state.limitReached && items.length >= GUEST_SAVES_LIMIT,
  }));
}

function write(items: GuestSaveItem[], owner?: string) {
  publish({ items, owner: items.length ? owner : undefined });
  try {
    if (items.length)
      localStorage.setItem(
        GUEST_SAVES_KEY,
        JSON.stringify({ v: 1, items, owner }),
      );
    else localStorage.removeItem(GUEST_SAVES_KEY);
    useGuestSaves.setState({ storageUnavailable: false });
  } catch {
    useGuestSaves.setState({ storageUnavailable: true });
  }
}

export function syncGuestSaves() {
  const queue = readQueue();
  publish(queue);
  return queue.items;
}

/** A replay has begun for this account, automatically or by its own choice. */
export function claimGuestSaves(userId: string) {
  const { items } = readQueue();
  // Everything queued so far is that account's now, whoever added it.
  if (items.length)
    write(
      items.map(({ guestLists: _, heldVerdict: __, ...item }) => item),
      userId,
    );
}

/**
 * What a guest may see: the whole queue while it is nobody's, and only what was
 * added afterwards once it is on its way to an account.
 */
export function visibleGuestSaves(
  items: GuestSaveItem[],
  owner?: string,
): GuestSaveItem[] {
  if (!owner) return items;
  return items.flatMap((item) =>
    item.guestLists?.length ? [{ ...item, listTypes: item.guestLists }] : [],
  );
}

/** The lists of one title as a guest sees them now. */
export function guestListsOf(title: TitleKey): ListType[] {
  const { items, owner } = readQueue();
  return (
    visibleGuestSaves(items, owner).find((item) => isSameTitle(item, title))
      ?.listTypes ?? []
  );
}

type GuestTitle = Omit<
  GuestSaveItem,
  "listTypes" | "guestLists" | "heldVerdict" | "datesCheckedAt" | "at"
>;

/** The owner's verdict of a claimed title, whether or not it was replaced. */
const ownerVerdict = (item: GuestSaveItem) =>
  item.heldVerdict ??
  item.listTypes.find(
    (list) => isVerdict(list) && !item.guestLists?.includes(list),
  );

/** Kept only while the lists alone would not tell that it is the owner's. */
const holding = (
  held: ListType | undefined,
  listTypes: ListType[],
  guestLists: ListType[],
) =>
  held && (!listTypes.includes(held) || guestLists.includes(held))
    ? { heldVerdict: held }
    : {};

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

function refuse(queue: Queue): "full" {
  publish(queue);
  useGuestSaves.setState({ limitReached: true });
  return "full";
}

/**
 * Adds lists to a title. `at` is for a choice made earlier than now, so that it
 * is not taken for a fresh one.
 */
export function queueGuestSave(
  title: GuestTitle,
  listTypes: ListType[],
  at?: number,
): "queued" | "full" {
  const { items, owner } = readQueue();
  const existing = items.find((item) => isSameTitle(item, title));
  if (!existing && items.length >= GUEST_SAVES_LIMIT)
    return refuse({ items, owner });
  const all = mergeLists(existing?.listTypes ?? [], listTypes);
  const guestLists = owner
    ? mergeLists(existing?.guestLists ?? [], listTypes).filter((entry) =>
        all.includes(entry),
      )
    : [];
  const next: GuestSaveItem = {
    ...(existing ? mergeTitle(existing, title) : title),
    listTypes: all,
    ...(guestLists.length && { guestLists }),
    ...holding(
      owner && existing ? ownerVerdict(existing) : undefined,
      all,
      guestLists,
    ),
    ...(existing?.datesCheckedAt !== undefined && {
      datesCheckedAt: existing.datesCheckedAt,
    }),
    at: at === undefined ? Date.now() : Math.max(existing?.at ?? 0, at),
  };
  write(
    existing
      ? items.map((item) => (item === existing ? next : item))
      : [...items, next],
    owner,
  );
  return "queued";
}

/**
 * Sets exactly the lists a guest sees for one title; none takes it out of view.
 * What another account's replay still holds stays where it is.
 */
export function setGuestLists(
  key: TitleKey,
  lists: ListType[],
  release?: GuestTitle,
): "queued" | "full" {
  const { items, owner } = readQueue();
  const existing = items.find((item) => isSameTitle(item, key));
  if (!existing) {
    return release && lists.length
      ? queueGuestSave(release, lists)
      : "queued";
  }
  const visible =
    visibleGuestSaves([existing], owner)[0]?.listTypes ?? ([] as ListType[]);
  const added = lists.filter((entry) => !visible.includes(entry));
  const removed = visible.filter((entry) => !lists.includes(entry));
  let all = mergeLists(
    existing.listTypes.filter((entry) => !removed.includes(entry)),
    added,
  );
  let held = owner ? ownerVerdict(existing) : undefined;
  if (held && removed.includes(held) && !added.some(isVerdict)) {
    // The guest took back that very list.
    held = undefined;
  } else if (held && removed.some(isVerdict) && !all.some(isVerdict)) {
    // The guest's own verdict is gone: the owner's one returns, still hidden.
    all = [...all, held];
  }
  const guestLists = owner ? all.filter((entry) => lists.includes(entry)) : [];
  const { guestLists: _, heldVerdict: __, ...rest } = existing;
  // A removal alone changes nothing else about the title.
  const title =
    release && (added.length || !removed.length)
      ? mergeTitle(existing, release)
      : {};
  const next: GuestSaveItem = {
    ...rest,
    ...title,
    listTypes: all,
    ...(guestLists.length && { guestLists }),
    ...holding(held, all, guestLists),
    at: added.length ? Date.now() : existing.at,
  };
  write(
    all.length
      ? items.map((item) => (item === existing ? next : item))
      : items.filter((item) => item !== existing),
    owner,
  );
  return "queued";
}

/** Drops the matching lists of one title, and the title once none are left. */
export function removeGuestLists(
  title: TitleKey,
  matches: (listType: ListType) => boolean = () => true,
) {
  const { items, owner } = readQueue();
  const existing = items.find((item) => isSameTitle(item, title));
  if (!existing) return;
  const { guestLists: kept = [], heldVerdict, ...rest } = existing;
  const dropsHeld = heldVerdict !== undefined && matches(heldVerdict);
  if (!dropsHeld && !existing.listTypes.some(matches)) return;
  const held = dropsHeld ? undefined : heldVerdict;
  let listTypes = existing.listTypes.filter((entry) => !matches(entry));
  if (held && !listTypes.some(isVerdict)) listTypes = [...listTypes, held];
  const guestLists = kept.filter((entry) => !matches(entry));
  write(
    listTypes.length
      ? items.map((item) =>
          item === existing
            ? {
                ...rest,
                listTypes,
                ...(guestLists.length && { guestLists }),
                ...holding(held, listTypes, guestLists),
              }
            : item,
        )
      : items.filter((item) => item !== existing),
    owner,
  );
}

/** Titles on show that have no date and no recent answer about one. */
export function undatedGuestSaves(): GuestSaveItem[] {
  const { items, owner } = readQueue();
  const stale = Date.now() - DATES_FRESH_MS;
  return visibleGuestSaves(items, owner).filter(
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
  const { items, owner } = readQueue();
  let changed = false;
  const next = items.map((item) => {
    const answer = answers.find((entry) => isSameTitle(entry, item));
    if (!answer) return item;
    const updated = withAnswer(item, answer);
    if (updated !== item) changed = true;
    return updated;
  });
  if (changed) write(next, owner);
}

export function clearGuestSaves() {
  write([]);
  useGuestSaves.setState({ limitReached: false });
}

export function dismissGuestLimit() {
  useGuestSaves.setState({ limitReached: false });
}
