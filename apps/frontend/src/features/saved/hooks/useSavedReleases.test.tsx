import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "../../../shared/state/auth";
import { webApi } from "../../../shared/api/http";
import { webQueryClient } from "../../../shared/api/queryClient";
import { toggleListType } from "../../../shared/lib/listMeta";
import type { ListType } from "../../../shared/types/releases";
import { track } from "../../../shared/lib/analytics";
import { retrySavedWrite } from "../api/savedApi";
import {
  GUEST_SAVES_LIMIT,
  queueGuestSave,
  useGuestSaves,
} from "../store/guestSaves";
import { useSavedStore } from "../store/savedStore";
import { hydrateSavedWrites, useSavedWrites } from "../store/savedWrites";
import { useSavedReleases } from "./useSavedReleases";

vi.mock("../../../shared/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/search" }));
vi.mock("../../../shared/api/http", () => ({
  webApi: { post: vi.fn(), request: vi.fn() },
  requestApi: vi.fn(),
}));

const film = { id: 101, mediaType: "movie" as const, title: "Мідорі" };
const release = {
  title: film.title,
  type: "movie" as const,
  nextRelease: "",
  source: "tmdb",
  status: "released" as const,
};
const STATUSES = ["favorite", "liked", "watched", "disliked"];

// The server keeps one row per list, with the backend's status rule.
let server: ListType[] = [];
let fail: { POST?: number; DELETE?: number; GET?: number } = {};
let held: Promise<void> | null = null;
// The next POST is applied, but its answer is lost.
let loseAnswer = false;
let failSaveOf: ListType | null = null;
const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
  const method = (init?.method ?? "GET") as "GET" | "POST" | "DELETE";
  if (held) await held;
  if (fail[method]) {
    fail[method]! -= 1;
    return new Response("{}", { status: 503 });
  }
  if (method === "POST") {
    const type = JSON.parse(String(init!.body)).listType as ListType;
    if (failSaveOf === type) {
      failSaveOf = null;
      return new Response("{}", { status: 503 });
    }
    server = server.filter(
      (entry) =>
        entry !== type &&
        !(STATUSES.includes(type) && STATUSES.includes(entry)),
    );
    server.push(type);
    if (loseAnswer) {
      loseAnswer = false;
      return new Response("{}", { status: 503 });
    }
  }
  if (method === "DELETE") {
    const type = new URL(String(url), "http://x").searchParams.get("listType");
    server = server.filter((entry) => entry !== type);
  }
  const items = server.length
    ? [{ ...release, tmdbId: 101, mediaType: "movie", listTypes: server }]
    : [];
  return new Response(JSON.stringify({ items }), { status: 200 });
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={webQueryClient}>{children}</QueryClientProvider>
);
const idle = () =>
  waitFor(() =>
    expect(
      useSavedWrites.getState().writes.some((w) => w.status === "pending"),
    ).toBe(false),
  );
const failed = () => useSavedWrites.getState().writes;

async function signIn() {
  const { result } = renderHook(() => useAuth());
  vi.mocked(webApi.post).mockResolvedValueOnce({
    status: 200,
    data: { user: { id: "viewer", email: "a@b.c" }, accessToken: "t" },
  });
  await act(() => result.current.login("a@b.c", "test-password"));
}
async function mount(initial: ListType[]) {
  server = [...initial];
  await signIn();
  const { result } = renderHook(() => useSavedReleases(), { wrapper });
  return result;
}
async function loaded(initial: ListType[]) {
  const result = await mount(initial);
  await waitFor(() =>
    expect(result.current.getListTypes(film)).toEqual(initial),
  );
  return result;
}
type Hook = Awaited<ReturnType<typeof mount>>;
const press = (result: Hook, type: ListType) =>
  act(() => {
    result.current.setSuggestionLists(
      film,
      toggleListType(result.current.getListTypes(film), type),
      release,
    );
  });
const retryAll = async () => {
  for (const write of failed()) {
    await act(() => retrySavedWrite(write.id).catch(() => undefined));
  }
  await idle();
};
function hold() {
  let open!: () => void;
  held = new Promise<void>((resolve) => (open = resolve));
  return () => {
    held = null;
    open();
  };
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fail = {};
  held = null;
  loseAnswer = false;
  failSaveOf = null;
  sessionStorage.clear();
  localStorage.clear();
  useSavedWrites.setState({
    writes: [],
    hydrated: false,
    storageUnavailable: false,
  });
  webQueryClient.clear();
  useSavedStore.setState({ saved: [], isReady: false });
});
afterEach(async () => {
  await idle();
  const { result } = renderHook(() => useAuth());
  vi.mocked(webApi.post).mockResolvedValue({ status: 204, data: {} });
  await act(() => result.current.logout());
  webQueryClient.clear();
  vi.unstubAllGlobals();
});

describe("moving a title between lists", () => {
  it("keeps the old list when the add fails, and a retry finishes the move", async () => {
    const result = await loaded(["watchlist"]);
    fail.POST = 1;
    await press(result, "watched");
    await idle();
    expect(server).toEqual(["watchlist"]);
    expect(failed()).toHaveLength(1);
    await retryAll();
    expect(server).toEqual(["watched"]);
    expect(failed()).toEqual([]);
  });

  it("finishes the move by retry when the removal fails", async () => {
    const result = await loaded(["watchlist"]);
    fail.DELETE = 1;
    await press(result, "watched");
    await idle();
    expect(failed().map((w) => w.operation.kind)).toEqual(["remove"]);
    await retryAll();
    expect(server).toEqual(["watched"]);
    expect(failed()).toEqual([]);
  });

  it("writes nothing before the saved list has loaded", async () => {
    const release_ = hold();
    const result = await mount(["watchlist"]);
    let outcome;
    act(() => {
      outcome = result.current.setSuggestionLists(film, ["watched"], release);
    });
    expect(outcome).not.toBe("ok");
    expect(result.current.isSavedLoaded).toBe(false);
    release_();
    await waitFor(() => expect(result.current.isSavedLoaded).toBe(true));
    expect(server).toEqual(["watchlist"]);
  });

  it("writes nothing after the saved list failed to load", async () => {
    fail.GET = 10;
    const result = await mount(["watchlist"]);
    await act(async () => {});
    act(() => {
      result.current.toggleListType(film, "watched", release);
      result.current.addRelease(release, { tmdbId: 101, mediaType: "movie" }, [
        "watched",
      ]);
    });
    await idle();
    expect(server).toEqual(["watchlist"]);
    expect(result.current.isSavedLoaded).toBe(false);
  });

  const shortcuts = [
    [
      "toggleListType",
      (result: Hook, type: ListType) =>
        result.current.toggleListType(film, type, release),
    ],
    [
      "addRelease",
      (result: Hook, type: ListType) =>
        result.current.addRelease(
          release,
          { tmdbId: 101, mediaType: "movie" },
          [type],
        ),
    ],
  ] as const;

  it.each(shortcuts)("%s moves the watchlist to a verdict", async (_n, save) => {
    const result = await loaded(["watchlist"]);
    act(() => void save(result, "watched"));
    await idle();
    expect(server).toEqual(["watched"]);
  });

  it.each(shortcuts)(
    "%s to the watchlist never erases a verdict",
    async (_n, save) => {
      const result = await loaded(["favorite"]);
      act(() => void save(result, "watchlist"));
      await idle();
      expect(server).toEqual(["favorite", "watchlist"]);
    },
  );

  it.each(shortcuts)(
    "%s to the watchlist keeps a verdict that is still being saved",
    async (_n, save) => {
      const result = await loaded(["follow"]);
      const open = hold();
      failSaveOf = "favorite";
      await press(result, "favorite");
      act(() => void save(result, "watchlist"));
      open();
      await idle();
      expect(server).toEqual(["follow", "watchlist"]);
      await retryAll();
      expect([...server].sort()).toEqual(["favorite", "follow", "watchlist"]);
      expect(failed()).toEqual([]);
    },
  );

  it.each([
    ["favorite", "watchlist", true],
    ["watchlist", "favorite", true],
    ["favorite", "watchlist", false],
    ["watchlist", "favorite", false],
  ] as const)(
    "retrying %s, then %s keeps both unfinished saves (answer lost: %s)",
    async (first, second, lost) => {
      const result = await loaded(["watched", "follow"]);
      const open = lost ? () => {} : hold();
      if (lost) loseAnswer = true;
      else fail.POST = 2;
      await press(result, "favorite");
      if (lost) {
        await idle();
        failSaveOf = "watchlist";
      }
      act(() => {
        result.current.toggleListType(film, "watchlist", release);
      });
      open();
      await idle();
      expect(failed()).toHaveLength(2);
      useSavedWrites.setState({ writes: [], hydrated: false });
      act(() => hydrateSavedWrites());
      for (const type of [first, second]) {
        const write = failed().find(
          (entry) => entry.operation.payload.listType === type,
        );
        await act(() => retrySavedWrite(write!.id));
        await idle();
      }
      expect([...server].sort()).toEqual(["favorite", "follow", "watchlist"]);
      expect(failed()).toEqual([]);
    },
  );

  it("the status bar moves a verdict to the watchlist", async () => {
    const result = await loaded(["watched"]);
    await press(result, "watchlist");
    await idle();
    expect(server).toEqual(["watchlist"]);
  });

  it.each(["lost answer", "failed removal"])(
    "an undo that also brings a follow back keeps the old list after a %s",
    async (how) => {
      const result = await loaded(["watchlist", "follow"]);
      await press(result, "follow");
      await idle();
      if (how === "lost answer") loseAnswer = true;
      else fail.DELETE = 1;
      await press(result, "watched");
      await idle();
      await waitFor(() =>
        expect(result.current.getListTypes(film)).toContain("watchlist"),
      );
      act(() => {
        result.current.setSuggestionLists(
          film,
          ["watchlist", "follow"],
          release,
        );
      });
      await idle();
      await retryAll();
      expect([...server].sort()).toEqual(["follow", "watchlist"]);
      expect(failed()).toEqual([]);
    },
  );

  it.each([
    ["a newer verdict", ["favorite"], ["favorite"]],
    ["unmarking", ["watched"], []],
    ["going back", ["watchlist"], ["watchlist"]],
  ] as const)(
    "ends with the last choice after %s while the add fails",
    async (_name, presses, expected) => {
      const result = await loaded(["watchlist"]);
      const open = hold();
      fail.POST = 1;
      await press(result, "watched");
      for (const type of presses) await press(result, type);
      open();
      await idle();
      await retryAll();
      expect(server).toEqual(expected);
    },
  );

  it.each(["favorite", "watched"] as const)(
    "moves on to %s after a failed move",
    async (type) => {
      const result = await loaded(["watchlist"]);
      fail.POST = 1;
      await press(result, "watched");
      await idle();
      await waitFor(() =>
        expect(result.current.getListTypes(film)).toEqual(["watchlist"]),
      );
      await press(result, type);
      await idle();
      expect(server).toEqual([type]);
      expect(failed()).toEqual([]);
    },
  );

  it("lets a new verdict take over a failed removal", async () => {
    const result = await loaded(["watchlist"]);
    fail.DELETE = 1;
    await press(result, "watched");
    await idle();
    await press(result, "favorite");
    await idle();
    expect(server).toEqual(["favorite"]);
    expect(failed()).toEqual([]);
  });

  it("keeps the old list when the new status is unmarked after a failed removal", async () => {
    const result = await loaded(["watchlist"]);
    fail.DELETE = 1;
    await press(result, "watched");
    await idle();
    await waitFor(() =>
      expect(result.current.getListTypes(film)).toEqual([
        "watchlist",
        "watched",
      ]),
    );
    await press(result, "watched");
    await idle();
    await retryAll();
    expect(server).toEqual(["watchlist"]);
    expect(failed()).toEqual([]);
  });

  it.each([
    ["keeps the old list when the new status is unmarked", "watched", "watchlist"],
    ["keeps the new status when the old list is unmarked", "watchlist", "watched"],
  ] as const)("%s after a lost answer", async (_name, unmark, kept) => {
    const result = await loaded(["watchlist"]);
    loseAnswer = true;
    await press(result, "watched");
    await idle();
    await waitFor(() =>
      expect(result.current.getListTypes(film)).toEqual([
        "watchlist",
        "watched",
      ]),
    );
    await press(result, unmark);
    await idle();
    expect(server).toEqual([kept]);
    await retryAll();
    expect(server).toEqual([kept]);
    expect(failed()).toEqual([]);
  });

  it("keeps the list gone back to when its own save fails", async () => {
    const result = await loaded(["watchlist"]);
    const open = hold();
    await press(result, "watched");
    await press(result, "watchlist");
    failSaveOf = "watchlist";
    open();
    await idle();
    expect(server).toContain("watchlist");
    await retryAll();
    expect(server).toEqual(["watchlist"]);
    expect(failed()).toEqual([]);
  });

  it.each(["unmarked", "removed"])(
    "does not bring a title back by retry once it is %s after a failed move",
    async (how) => {
      const result = await loaded(["watchlist"]);
      fail.POST = 1;
      await press(result, "watched");
      await idle();
      await waitFor(() =>
        expect(result.current.getListTypes(film)).toEqual(["watchlist"]),
      );
      if (how === "unmarked") await press(result, "watchlist");
      else act(() => result.current.removeRelease(result.current.saved[0].id));
      await idle();
      await retryAll();
      expect(server).toEqual([]);
      expect(failed()).toEqual([]);
    },
  );

  it("undoes a move with the callback captured before it", async () => {
    const result = await loaded(["watchlist"]);
    const before = result.current.setSuggestionLists;
    await press(result, "watched");
    await idle();
    act(() => {
      before(film, ["watchlist"], release);
    });
    await idle();
    expect(server).toEqual(["watchlist"]);
  });

  it("ends with the last of several quick choices", async () => {
    const result = await loaded(["watchlist"]);
    const open = hold();
    for (const type of ["watched", "favorite", "watchlist", "liked"] as const)
      await press(result, type);
    open();
    await idle();
    expect(server).toEqual(["liked"]);
    expect(failed()).toEqual([]);
  });

  it("keeps the pending removal through a reload", async () => {
    const result = await loaded(["watchlist"]);
    fail.POST = 1;
    await press(result, "watched");
    await idle();
    const [{ id }] = failed();
    // Memory is lost, the journal in storage is not.
    useSavedWrites.setState({ writes: [], hydrated: false });
    act(() => hydrateSavedWrites());
    await act(() => retrySavedWrite(id));
    await idle();
    expect(server).toEqual(["watched"]);
    expect(failed()).toEqual([]);
  });

  it("survives the same retry pressed twice", async () => {
    const result = await loaded(["watchlist"]);
    fail.POST = 1;
    await press(result, "watched");
    await idle();
    const [{ id }] = failed();
    await act(async () => {
      await Promise.allSettled([retrySavedWrite(id), retrySavedWrite(id)]);
    });
    await idle();
    expect(server).toEqual(["watched"]);
    expect(failed()).toEqual([]);
  });

  it("lets a guest save only once the session is known to be absent", async () => {
    let finish: (() => void) | undefined;
    vi.mocked(webApi.post).mockReset();
    vi.mocked(webApi.post).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ status: 401, data: {} });
        }),
    );
    // The provider restores the session, as it does in the app.
    const { result } = renderHook(() => useSavedReleases(), {
      wrapper: ({ children }) => (
        <AuthProvider>{wrapper({ children })}</AuthProvider>
      ),
    });
    const save = () =>
      result.current.setSuggestionLists(film, ["watchlist"], release);
    expect(result.current.isSavedLoaded).toBe(false);
    expect(save()).toBe("loading");
    await waitFor(() => expect(webApi.post).toHaveBeenCalled());
    await act(async () => {
      finish?.();
    });
    expect(result.current.isSavedLoaded).toBe(true);
    expect(save()).toBe("queued");
  });
});

describe("the list kept for offline use", () => {
  const kept = () =>
    JSON.parse(localStorage.getItem("dropdate:offline-list:v1") ?? "null");

  it("follows what the account adds and removes", async () => {
    const result = await mount([]);
    await waitFor(() => expect(kept()?.items).toEqual([]));
    await waitFor(() => expect(result.current.isSavedLoaded).toBe(true));

    await press(result, "watchlist");
    await idle();
    await waitFor(() =>
      expect(kept().items).toEqual([{ title: film.title, date: "" }]),
    );

    await press(result, "watchlist");
    await idle();
    await waitFor(() => expect(kept().items).toEqual([]));
  });

  it("comes back with the next token after another tab took it away", async () => {
    await loaded(["watchlist"]);
    await waitFor(() => expect(kept()?.items).toHaveLength(1));
    localStorage.removeItem("dropdate:offline-list:v1");

    vi.mocked(webApi.post).mockResolvedValueOnce({
      status: 200,
      data: {
        accessToken: "next-token",
        user: { id: "viewer", email: "viewer@example.com" },
      },
    });
    const auth = renderHook(() => useAuth()).result;
    await act(() => auth.current.refresh());
    await waitFor(() => expect(kept()?.items).toHaveLength(1));
  });
});

describe("counting reminders", () => {
  const tmdb = { tmdbId: 101, mediaType: "movie" as const };
  const reminders = () =>
    vi
      .mocked(track)
      .mock.calls.filter(([event]) => event === "premiere_reminder_set");
  const counted = (surface?: string) => [
    "premiere_reminder_set",
    { ...(surface && { surface }), mediaType: "movie" },
  ];
  const ways = [
    [
      "setSuggestionLists",
      (result: Hook) =>
        result.current.setSuggestionLists(film, ["follow"], release),
    ],
    [
      "addRelease",
      (result: Hook) => result.current.addRelease(release, tmdb),
    ],
  ] as const;

  async function guest() {
    const { result: auth } = renderHook(() => useAuth());
    vi.mocked(webApi.post).mockResolvedValueOnce({ status: 401, data: {} });
    const view = render(<AuthProvider>{null}</AuthProvider>);
    await waitFor(() => expect(auth.current.isLoading).toBe(false));
    view.unmount();
    const { result } = renderHook(() => useSavedReleases(), { wrapper });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    return result;
  }

  beforeEach(() => {
    vi.mocked(track).mockClear();
    useGuestSaves.setState({
      items: [],
      owner: undefined,
      limitReached: false,
      savedHere: false,
    });
  });
  afterEach(() => window.history.pushState(null, "", "/"));

  describe.each(ways)("through %s", (_name, add) => {
    it.each([
      ["/", "guest_home"],
      ["/calendar", "calendar"],
      ["/search", undefined],
    ])("counts a guest's new reminder on %s once", async (path, surface) => {
      window.history.pushState(null, "", path);
      const result = await guest();
      act(() => void add(result));
      act(() => void add(result));
      expect(reminders()).toEqual([counted(surface)]);
    });

    it("counts an account's new reminder once", async () => {
      window.history.pushState(null, "", "/");
      const result = await loaded([]);
      await waitFor(() => expect(result.current.isSavedLoaded).toBe(true));
      act(() => void add(result));
      act(() => void add(result));
      await idle();
      expect(reminders()).toEqual([counted("home")]);
    });
  });

  it("counts nothing for a removal or another list beside a kept reminder", async () => {
    const result = await loaded(["follow"]);
    await press(result, "watched");
    await press(result, "follow");
    await idle();
    expect(reminders()).toEqual([]);
  });

  it("counts nothing when a guest removes a reminder or adds another list", async () => {
    const result = await guest();
    act(() => void result.current.addRelease(release, tmdb));
    vi.mocked(track).mockClear();
    act(() => void result.current.addRelease(release, tmdb, ["liked"]));
    act(() => result.current.removeRelease("tmdb:101:movie"));
    expect(reminders()).toEqual([]);
  });

  it("counts nothing for a full queue or a missing release", async () => {
    const result = await guest();
    act(() => {
      result.current.setSuggestionLists(film, ["follow"]);
    });
    act(() => {
      for (let id = 1; id <= GUEST_SAVES_LIMIT; id += 1) {
        queueGuestSave(
          { ...release, tmdbId: 1000 + id, mediaType: "movie" },
          ["liked"],
        );
      }
    });
    let outcome;
    act(() => {
      outcome = result.current.addRelease(release, tmdb);
    });
    expect(outcome).toBe("full");
    expect(reminders()).toEqual([]);
    expect(useGuestSaves.getState().savedHere).toBe(false);
  });

  it("counts nothing before the saved list has loaded", async () => {
    const open = hold();
    const result = await mount([]);
    act(() => void result.current.addRelease(release, tmdb));
    expect(reminders()).toEqual([]);
    open();
    await waitFor(() => expect(result.current.isSavedLoaded).toBe(true));
  });
});
