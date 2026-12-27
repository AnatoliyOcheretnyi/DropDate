import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();

vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "u1" }, accessToken: "token" }),
  fetchWithAuth: (...args: unknown[]) => request(...args),
}));

import { useNotifications } from "./useNotifications";

const wrapper = ({ children }: { children: ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

describe("useNotifications", () => {
  beforeEach(() => {
    request.mockReset();
  });

  // A friend recommendation lands for a user who follows nothing. The query
  // used to be gated on having a followed title, which left those notifications
  // stored, unread and invisible.
  it("fetches notifications for a signed-in user with an empty library", async () => {
    request.mockResolvedValue(
      new Response(JSON.stringify({
        items: [
          {
            id: "n1",
            tmdbId: 1,
            mediaType: "movie",
            title: "Дюна",
            eventType: "friend_recommendation",
            eventKey: "friend-recommendation:r1",
            createdAt: "2026-08-29T10:00:00Z",
          },
        ],
        unreadCount: 1,
      })),
    );

    const { result } = renderHook(() => useNotifications(), { wrapper });

    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.unreadCount).toBe(1);
    expect(request).toHaveBeenCalledWith(
      "/api/notifications",
      expect.anything(),
      "u1",
    );
  });

  const markWith = async (unreadCount: number) => {
    const item = (id: string) => ({ id, title: id, createdAt: "2026-08-29T10:00:00Z" });
    request.mockImplementation(async (url: string) =>
      url === "/api/notifications"
        ? new Response(JSON.stringify({ items: [item("n1"), item("n2")], unreadCount }))
        : new Response(null, { status: 204 }),
    );
    const { result } = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(2));
    await act(() => result.current.markAllRead());
    await waitFor(() => expect(result.current.unreadCount).toBe(0));
    const init = request.mock.calls.find(([url]) => url === "/api/notifications/read")![1];
    return { body: JSON.parse(init.body), wake: init.wake };
  };

  it("repeats marking by id, so a later notification stays unread", async () => {
    expect(await markWith(2)).toEqual({ body: { ids: ["n1", "n2"] }, wake: "repeat" });
  });

  it("marks everything once when the list does not show all unread ones", async () => {
    expect(await markWith(60)).toEqual({ body: { all: true }, wake: "once" });
  });
});
