import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestApi, webApi } from "../../../shared/api/http";
import { webQueryClient } from "../../../shared/api/queryClient";
import { AuthProvider, useAuth } from "../../../shared/state/auth";
import { useGuestReleaseDates } from "../hooks/useGuestReleaseDates";
import { useSavedReleases } from "../hooks/useSavedReleases";
import {
  applyGuestDates,
  claimGuestSaves,
  queueGuestSave,
  readGuestSaves,
  setGuestLists,
  undatedGuestSaves,
  useGuestSaves,
  visibleGuestSaves,
} from "./guestSaves";

vi.mock("../../../shared/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/search" }));
vi.mock("../../../shared/api/http", () => ({
  webApi: { post: vi.fn(), request: vi.fn() },
  requestApi: vi.fn(),
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2027-01-12T12:00:00Z").getTime();

const title = (
  tmdbId: number,
  nextRelease = "",
  status = "released",
  mediaType: "movie" | "tv" = "movie",
) => ({ tmdbId, mediaType, title: `Фільм ${tmdbId}`, status, nextRelease });
const visible = () => {
  const { items, owner } = useGuestSaves.getState();
  return visibleGuestSaves(items, owner).map((item) => [
    item.tmdbId,
    item.listTypes,
  ]);
};
const stored = () => readGuestSaves()[0];

type Asked = { clientId: string; tmdbId: number };
let asked: Asked[][] = [];
let answer: (item: Asked) => object;
const lookup = async (config: { data?: unknown }) => {
  const { items } = config.data as { items: Asked[] };
  asked.push(items);
  return {
    ok: true,
    status: 200,
    payload: {
      results: items.map((item) => ({
        clientId: item.clientId,
        ...answer(item),
      })),
    },
  };
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={webQueryClient}>{children}</QueryClientProvider>
);

async function boot() {
  vi.mocked(webApi.post).mockResolvedValueOnce({ status: 401, data: {} });
  const view = render(<AuthProvider>{null}</AuthProvider>);
  const auth = renderHook(() => useAuth()).result;
  await waitFor(() => expect(auth.current.isLoading).toBe(false));
  view.unmount();
  return auth;
}
async function signIn() {
  const auth = renderHook(() => useAuth()).result;
  vi.mocked(webApi.post).mockResolvedValueOnce({
    status: 200,
    data: { user: { id: "viewer", email: "a@b.c" }, accessToken: "t" },
  });
  await act(() => auth.current.login("a@b.c", "test-password"));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  localStorage.clear();
  sessionStorage.clear();
  useGuestSaves.setState({
    items: [],
    owner: undefined,
    limitReached: false,
    storageUnavailable: false,
    isRead: false,
  });
  asked = [];
  answer = () => ({ error: "not found" });
  vi.mocked(requestApi).mockImplementation(lookup as never);
  webQueryClient.clear();
  await boot();
});
afterEach(async () => {
  const auth = renderHook(() => useAuth()).result;
  vi.mocked(webApi.post).mockResolvedValue({ status: 204, data: {} });
  await act(() => auth.current.logout());
  vi.useRealTimers();
});

describe("owner's records", () => {
  it("are hidden from a guest, who sees only later saves and removes only those", () => {
    queueGuestSave(title(1), ["follow"]);
    queueGuestSave(title(2), ["liked"]);
    claimGuestSaves("viewer");
    expect(visible()).toEqual([]);

    queueGuestSave(title(1), ["watchlist"]);
    expect(visible()).toEqual([[1, ["watchlist"]]]);
    setGuestLists(title(1), []);
    expect(visible()).toEqual([]);
    expect(readGuestSaves().map((item) => item.listTypes)).toEqual([
      ["follow"],
      ["liked"],
    ]);
  });
});

describe("what a card knows", () => {
  it("does not erase a looked-up date, and a real later date replaces it", () => {
    queueGuestSave(title(1, "2027-03-01", "upcoming"), ["follow"]);
    queueGuestSave(title(1), ["watchlist"]);
    expect(stored()).toMatchObject({
      nextRelease: "2027-03-01",
      status: "upcoming",
    });
    queueGuestSave(title(1, "2027-04-01", "upcoming"), ["follow"]);
    expect(stored().nextRelease).toBe("2027-04-01");
  });

  it("does not replace a date ahead with an aired episode", () => {
    queueGuestSave(title(1, "2027-03-01", "upcoming", "tv"), ["follow"]);
    queueGuestSave(title(1, "2026-03-01", "ended", "tv"), ["watchlist"]);
    expect(stored()).toMatchObject({
      nextRelease: "2027-03-01",
      status: "upcoming",
    });
  });
});

describe("looked-up dates", () => {
  const key = { tmdbId: 1, mediaType: "movie" as const };

  it("are written without touching lists or the time, never for a removed title", () => {
    queueGuestSave(title(1), ["follow"]);
    const { at } = stored();
    vi.setSystemTime(NOW + 1000);
    applyGuestDates([{ ...key, info: { nextRelease: "2027-03-01" } }]);
    expect(stored()).toMatchObject({
      nextRelease: "2027-03-01",
      status: "upcoming",
      listTypes: ["follow"],
      at,
    });
    setGuestLists(key, []);
    applyGuestDates([{ ...key, info: { nextRelease: "2027-03-01" } }]);
    expect(readGuestSaves()).toEqual([]);
  });

  it("never include an aired episode", () => {
    queueGuestSave(title(1, "", "upcoming", "tv"), ["follow"]);
    applyGuestDates([
      {
        tmdbId: 1,
        mediaType: "tv",
        info: { nextRelease: "2026-01-01", status: "ended" },
      },
    ]);
    expect(stored()).toMatchObject({ nextRelease: "", status: "ended" });
  });

  it("are asked again after a day for «not found», and at once after a failure", () => {
    queueGuestSave(title(1), ["follow"]);
    applyGuestDates([{ ...key, error: "timeout" }]);
    expect(undatedGuestSaves()).toHaveLength(1);
    applyGuestDates([{ ...key, error: "not found" }]);
    expect(undatedGuestSaves()).toHaveLength(0);
    vi.setSystemTime(NOW + DAY + 1);
    expect(undatedGuestSaves()).toHaveLength(1);
  });
});

describe("background date lookup", () => {
  const saveThirty = () => {
    for (let id = 1; id <= 30; id += 1) queueGuestSave(title(id), ["follow"]);
  };

  it("asks for every undated title in batches of at most ten", async () => {
    saveThirty();
    renderHook(() => useGuestReleaseDates());
    await waitFor(() => expect(asked.flat()).toHaveLength(30));
    expect(asked.map((batch) => batch.length)).toEqual([10, 10, 10]);
  });

  it("does not send titles that belong to an owner", async () => {
    queueGuestSave(title(1), ["follow"]);
    claimGuestSaves("viewer");
    queueGuestSave(title(2), ["follow"]);
    renderHook(() => useGuestReleaseDates());
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked.flat().map((item) => item.tmdbId)).toEqual([2]);
  });

  it("sends nothing for an account", async () => {
    saveThirty();
    await signIn();
    renderHook(() => useGuestReleaseDates());
    await act(async () => undefined);
    expect(asked).toEqual([]);
  });

  it("stops on sign-in", async () => {
    saveThirty();
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => (finish = resolve));
    vi.mocked(requestApi).mockImplementation((async (config: never) => {
      const response = await lookup(config);
      await wait;
      return response;
    }) as never);
    renderHook(() => useGuestReleaseDates());
    await waitFor(() => expect(asked).toHaveLength(1));
    await signIn();
    await act(async () => finish());
    expect(asked).toHaveLength(1);
    expect(stored().datesCheckedAt).toBeUndefined();
  });
});

describe("the hook for a guest", () => {
  const suggestion = { id: 1, mediaType: "movie" as const, title: "Фільм 1" };

  it("reads the queue as a library", () => {
    queueGuestSave(title(1), ["favorite"]);
    const { result } = renderHook(() => useSavedReleases(), { wrapper });
    expect(result.current.isReady).toBe(true);
    expect(result.current.isSavedLoaded).toBe(true);
    expect(result.current.savedCount).toBe(1);
    expect(result.current.saved[0].id).toBe("tmdb:1:movie");
    expect(result.current.getListTypes(suggestion)).toEqual(["favorite"]);
    act(() => void result.current.toggleListType(suggestion, "disliked"));
    expect(result.current.getListTypes(suggestion)).toEqual(["disliked"]);
    act(() => void result.current.toggleListType(suggestion, "disliked"));
    expect(result.current.savedCount).toBe(0);
  });

  it("reports the titles of a failed refresh batch, and throws if all fail", async () => {
    for (let id = 1; id <= 12; id += 1)
      queueGuestSave(title(id, "2027-03-01"), ["follow"]);
    const { result } = renderHook(() => useSavedReleases(), { wrapper });
    vi.mocked(requestApi)
      .mockImplementationOnce(lookup as never)
      .mockRejectedValueOnce(new Error("offline"));
    let results: { error?: string; info?: unknown }[] = [];
    await act(async () => {
      results = (await result.current.refreshAll()).results;
    });
    expect(results).toHaveLength(12);
    expect(results.slice(10).every((entry) => entry.error)).toBe(true);

    vi.mocked(requestApi).mockRejectedValue(new Error("offline"));
    await act(() => expect(result.current.refreshAll()).rejects.toThrow());
  });
});
