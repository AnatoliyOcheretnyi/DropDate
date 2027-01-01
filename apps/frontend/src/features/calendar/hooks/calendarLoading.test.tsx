import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useSavedStore } from "../../saved/store/savedStore";
import { useCalendarReleases } from "./useCalendarReleases";

const api = vi.hoisted(() => ({
  loading: true,
  saved: vi.fn(),
  history: vi.fn(),
}));

vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({
    isLoading: api.loading,
    user: api.loading ? null : { id: "user" },
    accessToken: api.loading ? null : "test",
  }),
  fetchWithAuth: async () => {
    const { ok, payload } = await api.history();
    return new Response(JSON.stringify(payload), { status: ok ? 200 : 500 });
  },
}));
vi.mock("../../saved/api/savedApi", () => ({ fetchSavedRemote: api.saved }));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it.each(["saved", "history", "saved error", "history error"])(
  "waits for both sources when the last response is %s",
  async (last) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 0, 15, 12));
    api.loading = true;
    useSavedStore.getState().clear();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let finish!: () => void;
    const delay = new Promise<void>((resolve) => {
      finish = resolve;
    });
    api.saved.mockImplementation(async () => {
      if (last.startsWith("saved")) await delay;
      if (last === "saved error") throw new Error("500");
      return [{
        id: "movie",
        title: "Movie",
        type: "movie",
        listTypes: ["follow"],
        nextRelease: last === "saved" ? "2027-01-20" : "2027-09-30",
      }];
    });
    api.history.mockImplementation(async () => {
      if (last.startsWith("history")) await delay;
      return {
        ok: last !== "history error",
        payload: { items: [{
          id: "past",
          title: "Past",
          mediaType: "movie",
          releaseDate: last === "history" ? "2027-01-10" : "2026-12-10",
        }] },
      };
    });

    const { result, rerender } = renderHook(() => useCalendarReleases(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    // While the session is being restored the list is not known yet.
    expect(result.current.isReady).toBe(false);
    expect(result.current.canShowHint).toBe(false);
    api.loading = false;
    rerender();
    await waitFor(() => expect(result.current.totalCount).toBe(1));
    expect(result.current.periodEventCount).toBe(0);
    expect(result.current.canShowHint).toBe(false);
    finish();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    if (last.endsWith("error")) {
      expect(result.current.canShowHint).toBe(false);
    } else {
      await waitFor(() => expect(result.current.periodEventCount).toBe(1));
      expect(result.current.canShowHint).toBe(false);
      act(() => result.current.goNext());
      expect(result.current.canShowHint).toBe(true);
    }
    expect(api.saved).toHaveBeenCalledTimes(1);
    expect(api.history).toHaveBeenCalledTimes(1);
  }
);

it.each([
  ["saved", true],
  ["saved", false],
  ["history", true],
  ["history", false],
] as const)("keeps the hint while %s refetches (success: %s)", async (source, ok) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 15, 12));
  api.loading = false;
  useSavedStore.getState().clear();
  const saved = [{
    id: "movie",
    title: "Movie",
    type: "movie",
    listTypes: ["follow"],
    nextRelease: "2027-09-30",
  }];
  const history = {
    ok: true,
    payload: { items: [{
      id: "past",
      title: "Past",
      mediaType: "movie",
      releaseDate: "2026-12-10",
    }] },
  };
  api.saved.mockResolvedValue(saved);
  api.history.mockResolvedValue(history);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const { result } = renderHook(() => useCalendarReleases(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => expect(result.current.canShowHint).toBe(true));

  let finish!: () => void;
  const delay = new Promise<void>((resolve) => {
    finish = resolve;
  });
  api[source].mockImplementation(async () => {
    await delay;
    if (source === "history") return ok ? history : { ok: false };
    if (!ok) throw new Error("500");
    return saved;
  });
  act(() => {
    void client.refetchQueries({
      queryKey: [source === "saved" ? "saved" : "release-history"],
    });
  });
  await waitFor(() => expect(client.isFetching()).toBe(1));
  expect(result.current.canShowHint).toBe(true);
  finish();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(result.current.canShowHint).toBe(true);
  expect(result.current.totalCount).toBe(2);
  expect(result.current.nextReleaseDate).toEqual(new Date(2027, 8, 30));
});
