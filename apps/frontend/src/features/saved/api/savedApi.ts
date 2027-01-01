"use client";

import { requestApi } from "../../../shared/api/http";
import { fetchWithAuth, AuthError } from "../../../shared/state/auth";
import { webQueryClient } from "../../../shared/api/queryClient";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { publishUnlocks } from "../../../shared/lib/achievementBus";
import { track } from "../../../shared/lib/analytics";
import type { ReleaseInfo } from "../../../shared/lib/release";
import type { UnlockedAchievement } from "../../../shared/lib/achievements";
import type { ListType, SavedRelease } from "../../../shared/types/releases";
import {
  beginSavedWrite,
  completeSavedWrite,
  confirmSavedWrite,
  failSavedWrite,
  hasPendingSavedWrites,
  isSavedWriteCurrent,
  useSavedWrites,
  type SavedOperation,
  type SavedWrite,
} from "../store/savedWrites";
import { enqueueSavedWrite } from "../utils/savedWriteQueue";

export type BulkRefreshResult = {
  clientId: string;
  info?: ReleaseInfo;
  error?: string;
};

class SavedRequestError extends Error {
  constructor(public status: number) {
    super(
      status === 401 || status === 403
        ? "Сесія завершилась. Увійди знову та повтори збереження."
        : status === 429
          ? "Забагато запитів. Зачекай хвилину та повтори."
          : status >= 500
            ? "Сервер зараз недоступний. Спробуй повторити трохи пізніше."
            : "Сервер не підтвердив зміни. Спробуй повторити.",
    );
  }
}

async function requestSaved<T>(
  userId: string,
  url: string,
  init: Parameters<typeof fetchWithAuth>[1] & {},
): Promise<T> {
  const response = await fetchWithAuth(
    url,
    {
      ...init,
      credentials: "include",
      headers: { accept: "application/json", ...init.headers },
    },
    userId,
  );
  if (!response.ok) throw new SavedRequestError(response.status);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function fetchSavedRemote(
  userId: string,
  signal?: AbortSignal,
): Promise<SavedRelease[]> {
  const payload = await requestSaved<{ items: SavedRelease[] }>(
    userId,
    "/api/saved",
    { method: "GET", signal },
  );
  if (!Array.isArray(payload.items))
    throw new Error("Не вдалося завантажити збережене");
  return payload.items;
}

async function sendOperation(write: SavedWrite) {
  const { operation, userId } = write;
  if (operation.kind === "remove") {
    const params = new URLSearchParams({
      tmdbId: String(operation.payload.tmdbId),
      mediaType: operation.payload.mediaType,
    });
    if (operation.payload.listType)
      params.set("listType", operation.payload.listType);
    return requestSaved<void>(userId, `/api/saved/items?${params}`, {
      method: "DELETE",
      keepalive: true,
      wake: "repeat",
    });
  }
  return requestSaved<{ unlockedAchievements?: UnlockedAchievement[] }>(
    userId,
    operation.kind === "save" ? "/api/saved" : "/api/saved/items",
    {
      method: operation.kind === "save" ? "POST" : "PATCH",
      keepalive: true,
      wake: "repeat",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(operation.payload),
    },
  );
}

function refreshSavedQueries(userId: string) {
  // A partial server snapshot must not erase other optimistic writes.
  if (hasPendingSavedWrites(userId)) return;
  for (const queryKey of [
    webQueryKeys.saved(userId),
    webQueryKeys.notifications(userId),
    webQueryKeys.recommendations(userId),
    webQueryKeys.achievements(userId),
    ["home-collection", userId],
    ["daily-pick-state", userId],
  ]) {
    // Even a first-load query (without cached data) may have started before the
    // write. invalidateQueries alone can reuse that stale in-flight response.
    void webQueryClient.cancelQueries({ queryKey }).then(() => {
      if (!hasPendingSavedWrites(userId)) {
        return webQueryClient.invalidateQueries({ queryKey });
      }
    });
  }
  // A status decides whether a finished series stays on home. An unmounted rail
  // drops its cache, so a card that is gone never flashes on the way back.
  const queryKey = ["continue-watching", userId];
  void webQueryClient.cancelQueries({ queryKey }).then(() => {
    if (hasPendingSavedWrites(userId)) return;
    webQueryClient.removeQueries({ queryKey, type: "inactive" });
    return webQueryClient.invalidateQueries({ queryKey, type: "active" });
  });
}

function performSavedWrite(
  userId: string,
  title: string,
  operation: SavedOperation,
  replay?: boolean,
  keep?: ListType[],
): Promise<void> {
  // Journal before scheduling, including requests waiting behind another write.
  const write = beginSavedWrite(userId, title, operation, { replay, keep });
  void webQueryClient.cancelQueries({ queryKey: webQueryKeys.saved(userId) });
  const key = `${userId}:${operation.payload.mediaType}:${operation.payload.tmdbId}`;
  const send = async (entry: SavedWrite) => {
    try {
      return await sendOperation(entry);
    } catch (error) {
      const message =
        error instanceof SavedRequestError || error instanceof AuthError
          ? error.message
          : "Не вдалося підтвердити збереження. Перевір з’єднання та повтори.";
      failSavedWrite(entry.id, message);
      // A journal retry would not look at the account's lists first. Failed,
      // then dropped, so that its removal is not read as a confirmation.
      if (replay) completeSavedWrite(entry.id);
      throw error;
    }
  };
  return enqueueSavedWrite(
    key,
    async () => {
      const response = await send(write);
      // Only now, with the new list confirmed, may the old ones be left.
      const removals = confirmSavedWrite(write.id);
      if (response?.unlockedAchievements)
        publishUnlocks(response.unlockedAchievements);
      // Here, not in createSavedRemote, so that a confirmed retry counts too.
      if (write.operation.kind === "save") {
        const { mediaType, listType } = write.operation.payload;
        track("title_saved", { mediaType, listType });
      }
      let failure: unknown;
      for (const removal of removals) {
        // A newer choice may have taken this removal over meanwhile.
        if (!isSavedWriteCurrent(removal.id)) continue;
        try {
          await send(removal);
          completeSavedWrite(removal.id);
        } catch (error) {
          failure = error;
        }
      }
      if (failure) throw failure;
    },
    () => refreshSavedQueries(userId),
  );
}

export function retrySavedWrite(id: string): Promise<void> {
  const { writes } = useSavedWrites.getState();
  const write = writes.find(
    (entry) => entry.id === id && entry.status === "error",
  );
  if (!write) return Promise.resolve();
  const { userId, title, operation } = write;
  // A new choice forgets the saves it contradicts, so another unfinished save
  // of this title is still wanted: the retry must not supersede it.
  const keep = writes.flatMap(({ id: other, userId: owner, operation: op }) =>
    other !== id &&
    owner === userId &&
    op.kind === "save" &&
    op.payload.tmdbId === operation.payload.tmdbId &&
    op.payload.mediaType === operation.payload.mediaType
      ? [op.payload.listType]
      : [],
  );
  return performSavedWrite(userId, title, operation, undefined, keep);
}

export function createSavedRemote(
  userId: string,
  payload: Extract<SavedOperation, { kind: "save" }>["payload"],
  {
    replay,
    alsoRemove,
    keep,
  }: {
    replay?: boolean;
    alsoRemove?: ListType[];
    /** Lists the title stays in: their unfinished saves are not superseded. */
    keep?: ListType[];
  } = {},
) {
  return performSavedWrite(
    userId,
    payload.title,
    { kind: "save", payload, alsoRemove },
    replay,
    keep,
  );
}

export function removeSavedRemote(
  userId: string,
  payload: Extract<SavedOperation, { kind: "remove" }>["payload"],
  title: string,
) {
  return performSavedWrite(userId, title, { kind: "remove", payload });
}

export function patchSavedStatsRemote(
  userId: string,
  payload: Extract<SavedOperation, { kind: "stats" }>["payload"],
  title: string,
) {
  return performSavedWrite(userId, title, { kind: "stats", payload });
}

export async function bulkRefreshSaved(
  items: SavedRelease[],
): Promise<BulkRefreshResult[]> {
  const response = await requestApi<{
    results?: BulkRefreshResult[];
    message?: string;
  }>({
    url: "/api/bulk-refresh",
    wake: "repeat",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    data: {
      items: items.map((item) => ({
        clientId: item.id,
        title: item.title,
      })),
    },
  });

  if (!response.ok) {
    throw new Error(response.payload?.message || "Не вдалося оновити список");
  }

  return Array.isArray(response.payload?.results)
    ? response.payload.results
    : [];
}

/** Looks dates up for a guest's titles by id; nothing about the person is sent. */
export async function fetchGuestDates(
  items: {
    title: string;
    tmdbId: number;
    mediaType: "movie" | "tv";
  }[],
  signal?: AbortSignal,
): Promise<BulkRefreshResult[]> {
  const response = await requestApi<{ results?: BulkRefreshResult[] }>({
    url: "/api/bulk-refresh",
    wake: "repeat",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    data: {
      items: items.map(({ title, tmdbId, mediaType }) => ({
        clientId: `tmdb:${tmdbId}:${mediaType}`,
        title,
        tmdbId,
        mediaType,
      })),
    },
  });
  if (!response.ok || !Array.isArray(response.payload?.results))
    throw new Error("Не вдалося оновити список");
  return response.payload.results;
}
