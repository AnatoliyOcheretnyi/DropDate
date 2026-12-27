"use client";

import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationsResponse } from "../types/notifications";
import { apiResult } from "../../../shared/api/apiResult";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";

const emptyState = {
  items: [],
  unreadCount: 0,
} satisfies NotificationsResponse;

export function useNotifications() {
  const { user, accessToken } = useAuth();
  const queryClient = useQueryClient();
  // Anyone signed in has notifications to fetch. This used to be gated on the
  // user following at least one title, from when notifications were only
  // release alerts — but friend requests, recommendations and game challenges
  // arrive regardless of what the recipient tracks, and that gate left them
  // stored, unread and invisible for anyone with an empty "Підписка" list.
  const enabled = Boolean(user && accessToken);

  const notificationsQuery = useQuery({
    queryKey: webQueryKeys.notifications(user?.id ?? "guest"),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await apiResult<NotificationsResponse>(
        await fetchWithAuth("/api/notifications", { signal }, user?.id),
      );

      if (!response.ok) {
        return emptyState;
      }

      return {
        items: response.payload?.items || [],
        unreadCount: response.payload?.unreadCount || 0,
      };
    },
    staleTime: 1000 * 30,
  });

  const markAllReadMutation = useMutation({
    mutationFn: async () => {
      if (!user || !accessToken) {
        return;
      }

      const known = queryClient.getQueryData<NotificationsResponse>(
        webQueryKeys.notifications(user.id),
      );
      const ids = (known?.items ?? [])
        .filter((item) => !item.readAt)
        .map((item) => item.id);
      // By id a second send is harmless. "All" would also mark what arrived in
      // between, so it goes once, and only when the list does not show them all.
      const listed = ids.length > 0 && ids.length >= (known?.unreadCount ?? 0);

      const response = await fetchWithAuth(
        "/api/notifications/read",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(listed ? { ids } : { all: true }),
          wake: listed ? "repeat" : "once",
        },
        user.id,
      );
      if (!response.ok) throw new Error("Не вдалося позначити прочитаними");
      return listed ? ids : null;
    },
    onSuccess: (ids) => {
      const readAt = new Date().toISOString();
      queryClient.setQueryData<NotificationsResponse>(
        webQueryKeys.notifications(user?.id ?? "guest"),
        (previous) => {
          const items = previous?.items ?? [];
          const marked = (id: string) => !ids || ids.includes(id);
          return {
            items: items.map((item) =>
              item.readAt || !marked(item.id) ? item : { ...item, readAt },
            ),
            unreadCount: items.filter((item) => !item.readAt && !marked(item.id))
              .length,
          };
        },
      );
    },
  });

  const refresh = useCallback(async () => {
    if (!enabled) {
      return emptyState;
    }
    const result = await notificationsQuery.refetch();
    return result.data ?? emptyState;
  }, [enabled, notificationsQuery]);

  const markAllRead = useCallback(async () => {
    if (!enabled) {
      return;
    }
    await markAllReadMutation.mutateAsync();
  }, [enabled, markAllReadMutation]);

  return {
    // Show whatever the query has fetched, even if `enabled` momentarily flips
    // false during a token refresh: gating the *display* on it made an open
    // notifications popover blank out a couple of seconds after opening.
    items: notificationsQuery.data?.items ?? emptyState.items,
    unreadCount: notificationsQuery.data?.unreadCount ?? emptyState.unreadCount,
    isLoading: notificationsQuery.isLoading || markAllReadMutation.isPending,
    refresh,
    markAllRead,
  };
}
