"use client";

import { fetchWithAuth } from "../../../shared/state/auth";
import type { ListProgress } from "../../../shared/lib/achievements";
import type { PersonFollow } from "../../../shared/lib/release";
import type {
  FriendUser,
  Friendship,
  RelationshipStatus,
} from "../../../shared/types/friends";
import type { SavedRelease } from "../../../shared/types/releases";

/** Renews an expired session once; every failure reads as `failure`. */
async function call<T>(
  userId: string,
  url: string,
  failure: string,
  init: RequestInit = {},
): Promise<T | null> {
  let response: Response;
  try {
    response = await fetchWithAuth(url, init, userId);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error(failure);
  }
  if (!response.ok) throw new Error(failure);
  return (await response.json().catch(() => null)) as T | null;
}

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export type FriendSearchResult = { user: FriendUser; status: RelationshipStatus };

export async function searchFriends(
  userId: string,
  query: string,
  signal?: AbortSignal
): Promise<FriendSearchResult[]> {
  const payload = await call<{ results?: FriendSearchResult[] }>(
    userId,
    `/api/friends/search?${new URLSearchParams({ query })}`,
    "Не вдалося виконати пошук",
    { signal },
  );
  return Array.isArray(payload?.results) ? payload.results : [];
}

/** `query` is what finds the person, `userId` picks them among the results. */
export type FriendRequestTarget = { query: string; userId: string };

export async function sendFriendRequest(
  userId: string,
  target: FriendRequestTarget
): Promise<Friendship> {
  const failure = "Не вдалося надіслати запит у друзі. Спробуй ще раз.";
  const payload = await call<Friendship>(
    userId,
    "/api/friends/requests",
    failure,
    post(target),
  );
  if (!payload) throw new Error(failure);
  return payload;
}

export async function respondFriendRequest(
  userId: string,
  friendshipId: string,
  accept: boolean
): Promise<void> {
  await call(
    userId,
    "/api/friends/requests/respond",
    "Не вдалося відповісти на запит. Спробуй ще раз.",
    post({ friendshipId, accept }),
  );
}

export async function fetchFriends(
  userId: string,
  signal?: AbortSignal
): Promise<{ friends: Friendship[]; incoming: Friendship[]; outgoing: Friendship[] }> {
  const payload = await call<{
    friends?: Friendship[];
    incoming?: Friendship[];
    outgoing?: Friendship[];
  }>(userId, "/api/friends", "Не вдалося завантажити друзів", { signal });
  return {
    friends: payload?.friends ?? [],
    incoming: payload?.incoming ?? [],
    outgoing: payload?.outgoing ?? [],
  };
}

export async function removeFriendship(
  userId: string,
  friendshipId: string
): Promise<void> {
  await call(
    userId,
    `/api/friends?${new URLSearchParams({ friendshipId })}`,
    "Не вдалося видалити друга. Спробуй ще раз.",
    { method: "DELETE" },
  );
}

export async function fetchFriendSaved(
  userId: string,
  friendId: string,
  listType: string | undefined,
  signal?: AbortSignal
): Promise<SavedRelease[]> {
  const params = new URLSearchParams({ friendId, ...(listType ? { listType } : {}) });
  const payload = await call<{ items?: SavedRelease[] }>(
    userId,
    `/api/friends/saved?${params}`,
    "Не вдалося завантажити списки друга",
    { signal },
  );
  return Array.isArray(payload?.items) ? payload.items : [];
}

export async function fetchFriendAchievements(
  userId: string,
  friendId: string,
  signal?: AbortSignal
): Promise<ListProgress[]> {
  const payload = await call<{ lists?: ListProgress[] }>(
    userId,
    `/api/friends/achievements?${new URLSearchParams({ friendId })}`,
    "Не вдалося завантажити нагороди друга",
    { signal },
  );
  return Array.isArray(payload?.lists) ? payload.lists : [];
}

export async function fetchFriendFollows(
  userId: string,
  friendId: string,
  signal?: AbortSignal
): Promise<PersonFollow[]> {
  const payload = await call<{ items?: PersonFollow[] }>(
    userId,
    `/api/friends/follows?${new URLSearchParams({ friendId })}`,
    "Не вдалося завантажити людей друга",
    { signal },
  );
  return Array.isArray(payload?.items) ? payload.items : [];
}
