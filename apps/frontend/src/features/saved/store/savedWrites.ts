"use client";

import { create } from "zustand";
import type { ListType } from "../../../shared/types/releases";
import type { ReleaseInfo } from "../../../shared/lib/release";

type TitleRef = {
  tmdbId: number;
  mediaType: "movie" | "tv";
  listType?: ListType;
};
export type SavedOperation =
  | {
      kind: "save";
      payload: TitleRef & {
        title: string;
        nextRelease: string;
        status: ReleaseInfo["status"];
        posterUrl?: string;
        backdropUrl?: string;
        listType: ListType;
      };
      /** Lists to leave once the server has confirmed the main request. */
      alsoRemove?: ListType[];
    }
  | { kind: "remove"; payload: TitleRef; alsoRemove?: ListType[] }
  | {
      kind: "stats";
      alsoRemove?: undefined;
      payload: TitleRef & {
        listType: ListType;
        userRating?: number;
        watchCount?: number;
        lastWatchedAt?: string;
      };
    };
export type SavedWrite = {
  id: string;
  key: string;
  userId: string;
  title: string;
  operation: SavedOperation;
  status: "pending" | "error";
  message?: string;
  /** Sent by the guest-save replay, which alone may send it again. */
  replay?: boolean;
};

export const SAVED_WRITES_KEY = "dropdate:saved-writes:v1";
export const useSavedWrites = create<{
  writes: SavedWrite[];
  hydrated: boolean;
  storageUnavailable: boolean;
}>(() => ({ writes: [], hydrated: false, storageUnavailable: false }));

const listTypes = [
  "follow",
  "watchlist",
  "favorite",
  "liked",
  "watched",
  "disliked",
];
function isSavedWrite(value: unknown): value is SavedWrite {
  if (!value || typeof value !== "object") return false;
  const entry = value as SavedWrite;
  const op = entry.operation;
  const payload = op?.payload;
  return (
    typeof entry.id === "string" &&
    typeof entry.key === "string" &&
    typeof entry.userId === "string" &&
    typeof entry.title === "string" &&
    ["save", "remove", "stats"].includes(op?.kind) &&
    Boolean(payload) &&
    Number.isSafeInteger(payload.tmdbId) &&
    payload.tmdbId > 0 &&
    ["movie", "tv"].includes(payload.mediaType) &&
    (payload.listType === undefined
      ? op.kind === "remove"
      : listTypes.includes(payload.listType)) &&
    (op.alsoRemove === undefined ||
      (Array.isArray(op.alsoRemove) &&
        op.alsoRemove.every((type) => listTypes.includes(type)))) &&
    (op.kind !== "save" ||
      (typeof op.payload.title === "string" &&
        typeof op.payload.nextRelease === "string"))
  );
}

// Session storage is isolated per tab, survives reload, and never contains
// tokens. Hydration never automatically replays a potentially completed write.
// A replay write cut off by a reload is dropped: it is still in the guest queue.
export function hydrateSavedWrites() {
  if (useSavedWrites.getState().hydrated || typeof window === "undefined")
    return;
  try {
    const raw: unknown = JSON.parse(
      sessionStorage.getItem(SAVED_WRITES_KEY) || "[]",
    );
    const writes = Array.isArray(raw)
      ? raw
          .filter(isSavedWrite)
          .filter((entry) => !entry.replay)
          .map((entry): SavedWrite => ({
            ...entry,
            status: "error",
            message:
              "Збереження не підтверджене. Перевір список або повтори дію.",
          }))
      : [];
    useSavedWrites.setState({ writes, hydrated: true });
  } catch {
    useSavedWrites.setState({ hydrated: true, storageUnavailable: true });
  }
}

function storeWrites(writes: SavedWrite[]) {
  useSavedWrites.setState({ writes });
  try {
    sessionStorage.setItem(SAVED_WRITES_KEY, JSON.stringify(writes));
    useSavedWrites.setState({ storageUnavailable: false });
  } catch {
    useSavedWrites.setState({ storageUnavailable: true });
  }
}

export function beginSavedWrite(
  userId: string,
  title: string,
  operation: SavedOperation,
  { replay, keep = [] }: { replay?: boolean; keep?: ListType[] } = {},
) {
  hydrateSavedWrites();
  const { tmdbId, mediaType, listType } = operation.payload;
  const key = writeKey(userId, operation);
  // Whatever this write drops from the journal hands over its unfinished
  // removals. The guest replay never removes anything.
  const leaving = new Set<ListType>(operation.alsoRemove);
  const kept = useSavedWrites.getState().writes.filter((entry) => {
    const old = entry.operation;
    const sameTitle =
      entry.userId === userId &&
      old.payload.tmdbId === tmdbId &&
      old.payload.mediaType === mediaType;
    const newVerdict =
      sameTitle &&
      operation.kind === "save" &&
      listType !== "follow" &&
      old.payload.listType !== "follow" &&
      !(old.payload.listType && keep.includes(old.payload.listType)) &&
      // A newer verdict supersedes an older one for this title, and takes over
      // its removals. Independent follows are retained.
      (old.kind === "save" ||
        (!replay &&
          old.kind === "remove" &&
          old.payload.listType !== undefined));
    if (entry.key !== key && !newVerdict) return true;
    // The replay takes no removals over, so the move keeps its own entry.
    if (replay && old.alsoRemove?.length) return true;
    old.alsoRemove?.forEach((type) => leaving.add(type));
    if (newVerdict && old.payload.listType) leaving.add(old.payload.listType);
    return false;
  });
  // The list this write is about is never also removed by it.
  if (listType) leaving.delete(listType);
  const write: SavedWrite = {
    id: crypto.randomUUID(),
    key,
    userId,
    title,
    operation:
      operation.kind === "stats" || replay || !leaving.size
        ? operation
        : { ...operation, alsoRemove: [...leaving] },
    status: "pending",
    replay,
  };
  storeWrites([...kept, write]);
  return write;
}

/**
 * The user has chosen for a title to be in `keep` only. Its unfinished writes that say
 * otherwise are forgotten, so that a retry neither removes a kept list nor
 * brings a left one back. Returns the lists those writes may have reached or
 * were about to remove: the caller removes them.
 */
export function abandonSavedMoves(
  userId: string,
  { tmdbId, mediaType }: { tmdbId: number; mediaType: "movie" | "tv" },
  keep: ListType[],
): ListType[] {
  hydrateSavedWrites();
  const { writes } = useSavedWrites.getState();
  const left = new Set<ListType>();
  let changed = false;
  const kept = writes.flatMap((entry) => {
    const { operation } = entry;
    const { payload, alsoRemove } = operation;
    if (
      entry.userId !== userId ||
      payload.tmdbId !== tmdbId ||
      payload.mediaType !== mediaType
    )
      return [entry];
    const { listType } = payload;
    const isKept = Boolean(listType && keep.includes(listType));
    if (operation.kind === "save" && !isKept) {
      changed = true;
      left.add(operation.payload.listType);
      alsoRemove?.forEach((type) => left.add(type));
      return [];
    }
    // Follows are independent of the move.
    if (operation.kind === "remove" && isKept && listType !== "follow") {
      changed = true;
      return [];
    }
    // The move itself may be the unfinished write, with the removal still in it.
    if (!alsoRemove?.some((type) => keep.includes(type))) return [entry];
    changed = true;
    const rest = alsoRemove.filter((type) => !keep.includes(type));
    return [
      {
        ...entry,
        operation: { ...operation, alsoRemove: rest.length ? rest : undefined },
      } as SavedWrite,
    ];
  });
  if (changed) storeWrites(kept);
  return [...left].filter((type) => !keep.includes(type));
}

function writeKey(userId: string, { kind, payload }: SavedOperation) {
  const { tmdbId, mediaType, listType } = payload;
  return `${userId}:${mediaType}:${tmdbId}:${listType ?? "all"}:${kind === "stats" ? "stats" : "membership"}`;
}

/**
 * Completes a confirmed write and journals its removals in the same step. A
 * write that is no longer in the journal was superseded: its successor owns
 * the removals and sends them once it is confirmed itself.
 */
export function confirmSavedWrite(id: string): SavedWrite[] {
  const { writes } = useSavedWrites.getState();
  const write = writes.find((entry) => entry.id === id);
  if (!write) return [];
  const { tmdbId, mediaType } = write.operation.payload;
  const removals = (write.operation.alsoRemove ?? []).map(
    (listType): SavedWrite => {
      const operation: SavedOperation = {
        kind: "remove",
        payload: { tmdbId, mediaType, listType },
      };
      return {
        id: crypto.randomUUID(),
        key: writeKey(write.userId, operation),
        userId: write.userId,
        title: write.title,
        operation,
        status: "pending",
      };
    },
  );
  storeWrites([...writes.filter((entry) => entry.id !== id), ...removals]);
  return removals;
}

export function isSavedWriteCurrent(id: string) {
  return useSavedWrites.getState().writes.some((entry) => entry.id === id);
}

export function completeSavedWrite(id: string) {
  storeWrites(
    useSavedWrites.getState().writes.filter((entry) => entry.id !== id),
  );
}

export function failSavedWrite(id: string, message: string) {
  storeWrites(
    useSavedWrites
      .getState()
      .writes.map((entry) =>
        entry.id === id ? { ...entry, status: "error", message } : entry,
      ),
  );
}

export function hasPendingSavedWrites(userId: string) {
  return useSavedWrites
    .getState()
    .writes.some(
      (entry) => entry.userId === userId && entry.status === "pending",
    );
}
