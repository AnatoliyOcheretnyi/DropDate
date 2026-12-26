import { apiRequest } from "../../../shared/api/client";
import type {
  FriendSearchResult,
  FriendsResponse,
  Friendship,
} from "../model/friends";
import type { SavedItem } from "../../saved/store/savedStore";

export const getFriends = (signal?: AbortSignal) =>
  apiRequest<FriendsResponse>("/friends", { auth: true, signal });

export async function searchFriends(query: string, signal?: AbortSignal) {
  const response = await apiRequest<{ results?: FriendSearchResult[] }>(
    `/friends/search?query=${encodeURIComponent(query)}`,
    { auth: true, signal },
  );
  return response.results ?? [];
}

/** `query` is what finds the person, `userId` picks them among the results. */
export const sendFriendRequest = (target: { query: string; userId: string }) =>
  apiRequest<Friendship>("/friends/requests", {
    method: "POST",
    auth: true,
    body: target,
  });
export const respondFriendRequest = (friendshipId: string, accept: boolean) =>
  apiRequest<void>("/friends/requests/respond", {
    method: "POST",
    auth: true,
    body: { friendshipId, accept },
  });
export const removeFriendship = (friendshipId: string) =>
  apiRequest<void>(
    `/friends?friendshipId=${encodeURIComponent(friendshipId)}`,
    { method: "DELETE", auth: true },
  );

export async function getFriendSaved(friendId: string, signal?: AbortSignal) {
  const response = await apiRequest<{ items?: SavedItem[] }>(
    `/friends/saved?friendId=${encodeURIComponent(friendId)}`,
    { auth: true, signal },
  );
  return response.items ?? [];
}
