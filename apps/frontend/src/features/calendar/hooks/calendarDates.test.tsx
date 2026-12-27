import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedRelease } from "../../../shared/types/releases";
import { useCalendarReleases } from "./useCalendarReleases";

const mocks = vi.hoisted(() => ({
  saved: [] as SavedRelease[],
  request: vi.fn(),
}));

vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({
    saved: mocks.saved,
    savedCount: mocks.saved.length,
    isReady: true,
    isRemoteReady: true,
  }),
}));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({
    isLoading: false,
    user: { id: "user" },
    accessToken: "test",
  }),
  fetchWithAuth: async (url: string) => {
    const { payload } = await mocks.request({ url });
    return new Response(JSON.stringify(payload));
  },
}));
vi.mock("../../../shared/api/http", () => ({ requestApi: mocks.request }));

const item = (
  id: string,
  tmdbId: number,
  extra: Partial<SavedRelease> = {},
): SavedRelease => ({
  id,
  tmdbId,
  title: id,
  type: "movie",
  mediaType: "movie",
  source: "tmdb",
  status: "released",
  listTypes: ["follow"],
  nextRelease: "",
  ...extra,
});

let refreshOk = true;
const dates: Record<string, string> = {
  future: "2027-01-20T00:00:00Z",
  past: "2027-01-10T00:00:00Z",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 15, 12));
  refreshOk = true;
  mocks.request.mockImplementation(async ({ url, data }) => {
    if (url !== "/api/bulk-refresh") {
      return { ok: true, payload: { items: [] } };
    }
    if (!refreshOk) return { ok: false, payload: null };
    return {
      ok: true,
      payload: {
        results: data.items.map(({ clientId }: { clientId: string }) =>
          dates[clientId]
            ? { clientId, info: { nextRelease: dates[clientId] } }
            : { clientId, error: "not found" },
        ),
      },
    };
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

function renderCalendar() {
  const client = new QueryClient();
  const view = renderHook(() => useCalendarReleases(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { ...view, client };
}

const refreshCalls = () =>
  mocks.request.mock.calls.filter(([c]) => c.url === "/api/bulk-refresh");

describe("calendar dates of old undated subscriptions", () => {
  it("shows a fresh date on screen only, and ignores a past one", async () => {
    mocks.saved = [
      item("future", 1),
      item("past", 2),
      item("verdict", 3, { listTypes: ["liked"] }),
      item("dated", 4, { nextRelease: "2027-01-25T00:00:00Z" }),
    ];

    const { result, client } = renderCalendar();
    await waitFor(() => expect(result.current.totalCount).toBe(2));
    await waitFor(() => expect(client.isFetching()).toBe(0));

    expect(result.current.nextReleaseDate).toEqual(new Date(2027, 0, 20));
    expect(refreshCalls()).toHaveLength(1);
    expect(refreshCalls()[0][0].data).toEqual({
      items: [
        { clientId: "future", title: "future", tmdbId: 1, mediaType: "movie" },
        { clientId: "past", title: "past", tmdbId: 2, mediaType: "movie" },
      ],
    });
    expect(
      mocks.request.mock.calls.some(([c]) => c.url.startsWith("/api/saved")),
    ).toBe(false);
  });

  it("asks for at most twenty titles", async () => {
    mocks.saved = Array.from({ length: 25 }, (_, i) =>
      item(`id${String(i).padStart(2, "0")}`, i + 1),
    ).reverse();

    const { client } = renderCalendar();
    await waitFor(() => expect(refreshCalls()).toHaveLength(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));

    const sent = refreshCalls()[0][0].data.items;
    expect(sent).toHaveLength(20);
    expect(sent[0].clientId).toBe("id00");
  });

  it("keeps the other events when the lookup fails", async () => {
    refreshOk = false;
    mocks.saved = [
      item("future", 1),
      item("dated", 4, { nextRelease: "2027-01-25T00:00:00Z" }),
    ];

    const { result, client } = renderCalendar();
    await waitFor(() => expect(refreshCalls()).toHaveLength(1));
    await waitFor(() => expect(client.isFetching()).toBe(0));

    expect(result.current.totalCount).toBe(1);
  });
});
