import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuestSaveNotice } from "./GuestSaveNotice";
import { useSavedReleases } from "../hooks/useSavedReleases";
import { retrySavedWrite, removeSavedRemote, createSavedRemote } from "../api/savedApi";
import {
  applyGuestDates,
  claimGuestSaves,
  GUEST_SAVES_KEY,
  queueGuestSave,
  readGuestSaves,
  useGuestSaves,
} from "../store/guestSaves";
import { hydrateSavedWrites, useSavedWrites } from "../store/savedWrites";
import {
  readTastePicks,
  syncTastePicks,
  TASTE_PICKS_KEY,
  toggleTastePick,
  useTastePicks,
} from "../../home/store/tastePicks";
import { useSavedStore } from "../store/savedStore";
import { AuthProvider, useAuth } from "../../../shared/state/auth";
import { webApi } from "../../../shared/api/http";
import { webQueryClient } from "../../../shared/api/queryClient";
import { track } from "../../../shared/lib/analytics";
import type { ListType } from "../../../shared/types/releases";

vi.mock("../../../shared/lib/analytics", () => ({ track: vi.fn() }));
let pathname = "/search";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("../../../shared/api/http", () => ({
  webApi: { post: vi.fn(), request: vi.fn() },
  requestApi: vi.fn(),
}));
vi.mock("../../../widgets/AuthModal", () => ({
  AuthModal: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <div role="dialog">Вхід</div> : null,
}));

type Payload = { tmdbId: number; listType: ListType; title: string };
const DAY = 24 * 60 * 60 * 1000;

// A small account on the other side of `fetch`.
const server = new Map<number, ListType[]>();
let posts: Payload[] = [];
let gets = 0;
let onGet: (call: number) => Promise<Response | void> | Response | void;
let onPost: (payload: Payload) => Promise<Response | void> | Response | void;

const json = (body: unknown = {}, status = 200) =>
  new Response(JSON.stringify(body), { status });
const list = () =>
  json({
    items: [...server].map(([tmdbId, listTypes]) => ({
      tmdbId,
      mediaType: "movie",
      title: `Фільм ${tmdbId}`,
      listTypes,
    })),
  });
const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
  if (String(url).includes("/api/health")) return json();
  if (init?.method === "GET") {
    gets += 1;
    // What the server holds when the request arrives, unless a test says else.
    const answer = list();
    return (await onGet(gets)) ?? answer;
  }
  if (init?.method === "DELETE") return new Response(null, { status: 204 });
  const payload = JSON.parse(init!.body as string) as Payload;
  posts.push(payload);
  const failure = await onPost(payload);
  if (failure) return failure;
  server.set(payload.tmdbId, [
    ...(server.get(payload.tmdbId) ?? []),
    payload.listType,
  ]);
  return json();
});

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
}

const film = (tmdbId: number) => ({
  tmdbId,
  mediaType: "movie" as const,
  title: `Фільм ${tmdbId}`,
  status: "released" as const,
  nextRelease: "",
});
const queue = (tmdbId: number, listType: ListType) =>
  queueGuestSave(film(tmdbId), [listType]);
const queued = () =>
  readGuestSaves().map((item) => [item.tmdbId, item.listTypes]);
const user = (id: string) => ({
  id,
  email: `${id}@example.com`,
  username: id,
  isSuperuser: false,
});
const authHook = () => renderHook(() => useAuth()).result;
const session = (id: string, accessToken: string) => ({
  status: 200,
  data: { user: user(id), accessToken },
});
const signedOut = { status: 401, data: {} };

/** A page load: the provider restores the session, as `providers.tsx` does. */
async function boot(answer: object = signedOut) {
  vi.mocked(webApi.post).mockResolvedValueOnce(answer);
  const view = render(<AuthProvider>{null}</AuthProvider>);
  await waitFor(() => expect(authHook().current.isLoading).toBe(false));
  view.unmount();
}

async function signIn(id = "viewer", token = "token") {
  const auth = authHook();
  vi.mocked(webApi.post).mockResolvedValueOnce({
    status: 200,
    data: { user: user(id), accessToken: token },
  });
  await act(() => auth.current.login(`${id}@example.com`, "test-password"));
}
async function signOut() {
  const auth = authHook();
  vi.mocked(webApi.post).mockResolvedValue({ status: 204, data: {} });
  await act(() => auth.current.logout());
}
const posted = () => posts.map((entry) => [entry.tmdbId, entry.listType]);
const summary = (count: number) =>
  screen.findByText(`Дозбережено: ${count}`, { selector: "strong" });
const retryButton = () =>
  screen.findByRole("button", { name: "Повторити дозбереження" });
async function expireSession() {
  const auth = authHook();
  vi.mocked(webApi.post).mockResolvedValueOnce({ status: 401, data: {} });
  await act(() => auth.current.refresh());
}
/** A save made by the signed-in person, which the journal keeps as failed. */
async function failOwnSave(tmdbId: number, listType: ListType) {
  const answer = onPost;
  onPost = () => json({}, 503);
  await act(() =>
    expect(
      createSavedRemote("viewer", { ...film(tmdbId), listType }),
    ).rejects.toThrow(),
  );
  onPost = answer;
}
const journal = () => useSavedWrites.getState().writes;

beforeEach(async () => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  vi.mocked(webApi.post).mockReset();
  localStorage.clear();
  sessionStorage.clear();
  server.clear();
  posts = [];
  gets = 0;
  onGet = () => undefined;
  onPost = () => undefined;
  useGuestSaves.setState({
    items: [],
    limitReached: false,
    storageUnavailable: false,
    savedHere: false,
  });
  useSavedWrites.setState({
    writes: [],
    hydrated: false,
    storageUnavailable: false,
  });
  useSavedStore.setState({ saved: [], isReady: false });
  webQueryClient.clear();
  await boot();
});
afterEach(async () => {
  cleanup();
  await signOut();
  vi.mocked(track).mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const prompted = () =>
  vi.mocked(track).mock.calls.filter(([e]) => e === "save_login_prompted");

/** A guest's save the way every page makes it. */
function guestHook() {
  const { result } = renderHook(() => useSavedReleases(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={webQueryClient}>
        {children}
      </QueryClientProvider>
    ),
  });
  return (tmdbId: number) => {
    let outcome: string | undefined;
    act(() => {
      outcome = result.current.setSuggestionLists(
        { id: tmdbId, mediaType: "movie", title: `Фільм ${tmdbId}` },
        ["follow"],
        { ...film(tmdbId), type: "movie", source: "tmdb" },
      );
    });
    return outcome;
  };
}

// First in the file, in this order: the prompt event is counted once per page
// load, so nothing before the last of these may count it.
describe("counting the prompt", () => {
  it("says nothing of a list restored from storage", () => {
    queue(1, "follow");
    useGuestSaves.setState({ items: [] });
    render(<GuestSaveNotice />);
    expect(screen.getByRole("button", { name: "Увійти" })).toBeVisible();
    expect(prompted()).toHaveLength(0);
  });

  it("says nothing of a save made in another tab", () => {
    render(<GuestSaveNotice />);
    localStorage.setItem(
      GUEST_SAVES_KEY,
      JSON.stringify({
        v: 1,
        items: [{ ...film(1), listTypes: ["follow"], at: Date.now() }],
      }),
    );
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: GUEST_SAVES_KEY }),
      );
    });
    expect(screen.getByRole("button", { name: "Увійти" })).toBeVisible();
    expect(prompted()).toHaveLength(0);
  });

  it("says nothing of a save refused at the limit", () => {
    for (let id = 101; id <= 150; id += 1) queue(id, "follow");
    render(<GuestSaveNotice />);
    expect(guestHook()(1)).toBe("full");
    expect(screen.getByRole("alert")).toBeVisible();
    expect(prompted()).toHaveLength(0);
  });

  it("counts a new save beside a restored list, once for ten saves", () => {
    queue(100, "follow");
    const view = render(<GuestSaveNotice />);
    const save = guestHook();
    expect(prompted()).toHaveLength(0);
    for (let id = 1; id <= 10; id += 1) save(id);
    view.unmount();
    render(<GuestSaveNotice />);
    expect(prompted()).toEqual([["save_login_prompted"]]);
  });
});

describe("guest save notice", () => {
  it("asks a guest to sign in and replays without a reload", async () => {
    queue(1, "follow");
    const view = render(<GuestSaveNotice />);
    // Nothing is claimed while the session is still being restored.
    let answer!: (value: object) => void;
    vi.mocked(webApi.post).mockReturnValueOnce(
      new Promise<object>((resolve) => (answer = resolve)) as never,
    );
    const booting = render(<AuthProvider>{null}</AuthProvider>);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    await act(async () => answer(signedOut));
    booting.unmount();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Збережено в цьому браузері. Створи акаунт, щоб не загубити й отримувати нагадування під дзвіночком на сайті",
    );
    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    view.unmount();
    render(<GuestSaveNotice />);
    expect(fetchMock).not.toHaveBeenCalled();

    await signIn();
    await summary(1);
    expect(screen.getByText("Фільм 1")).toBeVisible();
    expect(posted()).toEqual([[1, "follow"]]);
    expect(queued()).toEqual([]);
    expect(localStorage.getItem(GUEST_SAVES_KEY)).toBeNull();
    expect(track).toHaveBeenCalledWith("save_replayed", { count: 1 });
    // Moving the queue into an account is not a new reminder.
    expect(track).not.toHaveBeenCalledWith(
      "premiere_reminder_set",
      expect.anything(),
    );
  });

  it("queues what two mounted hooks are given and replays it once", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={webQueryClient}>
        {children}
        <GuestSaveNotice />
      </QueryClientProvider>
    );
    const { result } = renderHook(
      () => ({ first: useSavedReleases(), second: useSavedReleases() }),
      { wrapper },
    );
    const release = {
      title: "Фільм 1",
      type: "movie" as const,
      nextRelease: "",
      source: "tmdb" as const,
      status: "released" as const,
    };
    const suggestion = {
      id: 2,
      mediaType: "movie" as const,
      title: "Фільм 2",
    };
    act(() => {
      expect(
        result.current.first.addRelease(release, {
          tmdbId: 1,
          mediaType: "movie",
        }),
      ).toBe("queued");
      expect(
        result.current.second.toggleListType(suggestion, "liked", release),
      ).toBe("queued");
    });
    expect(result.current.first.savedCount).toBe(2);
    expect(result.current.second.getListTypes(suggestion)).toEqual(["liked"]);
    expect(queued()).toEqual([
      [1, ["follow"]],
      [2, ["liked"]],
    ]);

    await signIn();
    await summary(2);
    expect(posted()).toEqual([
      [1, "follow"],
      [2, "liked"],
    ]);
  });

  it("replays only what is left after a guest's edits, once", async () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={webQueryClient}>
        {children}
        <GuestSaveNotice />
      </QueryClientProvider>
    );
    const { result } = renderHook(() => useSavedReleases(), { wrapper });
    act(() => {
      queue(1, "follow");
      queue(2, "liked");
      queue(3, "watchlist");
    });
    act(() => result.current.removeRelease("tmdb:1:movie"));
    act(
      () =>
        void result.current.setSuggestionLists(
          { id: 2, mediaType: "movie", title: "Фільм 2" },
          ["disliked"],
        ),
    );
    expect(result.current.savedCount).toBe(2);

    await signIn();
    await summary(2);
    expect(posted()).toEqual([
      [2, "disliked"],
      [3, "watchlist"],
    ]);
  });

  it("hides on «Зрозуміло», keeps the titles, and comes back on the next save", async () => {
    queue(1, "follow");
    render(<GuestSaveNotice />);
    fireEvent.click(screen.getByRole("button", { name: "Зрозуміло" }));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(queued()).toEqual([[1, ["follow"]]]);

    // A looked-up date is not a save.
    act(() =>
      applyGuestDates([
        { tmdbId: 1, mediaType: "movie", info: { nextRelease: "2030-01-01" } },
      ]),
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    // The next save comes later than the dismissed one.
    vi.useFakeTimers({ now: Date.now() + 1000, toFake: ["Date"] });
    act(() => void queue(2, "follow"));
    expect(screen.getByRole("status")).toHaveTextContent("Фільмів і серіалів: 2");
    fireEvent.click(screen.getByRole("button", { name: "Створити акаунт" }));
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  // Was «asks and counts, without names»: a queue an account owns is no longer
  // offered to anyone else at all, it waits for its owner.
  it("does not show or offer what waits for another account", async () => {
    queue(1, "follow");
    claimGuestSaves("someone");
    render(<GuestSaveNotice />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    await signIn();
    await act(async () => undefined);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(posts).toEqual([]);
    expect(queued()).toEqual([[1, ["follow"]]]);
  });

  it("replays after registration with e-mail confirmation and a new page load", async () => {
    queue(1, "watchlist");
    const before = render(<GuestSaveNotice />);
    const auth = authHook();
    vi.mocked(webApi.post).mockResolvedValueOnce({
      status: 202,
      data: { status: "verification_required" },
    });
    await act(() => auth.current.register("viewer@example.com", "test-password"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(queued()).toEqual([[1, ["watchlist"]]]);

    // The confirmation link loads a new page: only localStorage survives.
    before.unmount();
    useGuestSaves.setState({ items: [] });
    render(<GuestSaveNotice />);
    await signIn();
    await summary(1);
    expect(posted()).toEqual([[1, "watchlist"]]);
    expect(queued()).toEqual([]);
  });

  it("works on over damaged storage", async () => {
    localStorage.setItem(GUEST_SAVES_KEY, "{oops");
    render(<GuestSaveNotice />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    act(() => void queue(1, "follow"));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Збережено в цьому браузері. Створи акаунт, щоб не загубити й отримувати нагадування під дзвіночком на сайті",
    );
    await signIn();
    await summary(1);
    expect(posted()).toEqual([[1, "follow"]]);
  });

  it("sends nothing more after a sign-out in the middle", async () => {
    queue(1, "follow");
    queue(2, "follow");
    const first = gate();
    onPost = () => first.wait;
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(posts).toHaveLength(1));
    await signOut();
    await act(async () => first.open());
    await act(async () => undefined);
    expect(posts).toHaveLength(1);
    // Was «empty»: what arrived is gone, the unsent one waits for its owner.
    expect(queued()).toEqual([[2, ["follow"]]]);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("leaves a signed-in person's saves as they were: sent at once, not queued", async () => {
    render(<GuestSaveNotice />);
    await signIn();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={webQueryClient}>
        {children}
      </QueryClientProvider>
    );
    const { result } = renderHook(() => useSavedReleases(), { wrapper });
    await waitFor(() => expect(result.current.isReady).toBe(true));
    act(() => {
      expect(
        result.current.addRelease(
          {
            title: "Фільм 1",
            type: "movie",
            nextRelease: "",
            source: "tmdb",
            status: "released",
          },
          { tmdbId: 1, mediaType: "movie" },
        ),
      ).toBe("ok");
    });
    await waitFor(() => expect(posted()).toEqual([[1, "follow"]]));
    expect(localStorage.getItem(GUEST_SAVES_KEY)).toBeNull();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("replays at boot, and not again after a token refresh", async () => {
    queue(1, "follow");
    render(<GuestSaveNotice />);
    await boot(session("viewer", "booted"));
    await summary(1);

    const auth = authHook();
    queue(2, "follow");
    vi.mocked(webApi.post).mockResolvedValueOnce(session("viewer", "rotated"));
    await act(() => auth.current.refresh());
    await act(async () => undefined);
    expect(posted()).toEqual([[1, "follow"]]);
  });

  it("asks before replaying a queue older than a day", async () => {
    vi.useFakeTimers({ now: Date.now() - 25 * 60 * 60 * 1000, toFake: ["Date"] });
    queue(1, "follow");
    vi.useRealTimers();
    render(<GuestSaveNotice />);
    await signIn();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Додати 1 фільм чи серіал у цей акаунт?",
    );
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    await summary(1);
    expect(posted()).toEqual([[1, "follow"]]);
  });

  it("sends nothing for a follow or a verdict the account already has", async () => {
    server.set(1, ["follow"]);
    server.set(2, ["liked"]);
    queue(1, "follow");
    queue(2, "watched");
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(queued()).toEqual([]));
    expect(posts).toEqual([]);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(track).not.toHaveBeenCalledWith("save_replayed", expect.anything());
  });

  it("sends nothing when the list cannot be loaded, and offers a retry", async () => {
    queue(1, "follow");
    onGet = (call) => (call === 1 ? json({}, 503) : undefined);
    render(<GuestSaveNotice />);
    await signIn();
    const retry = await retryButton();
    expect(posts).toEqual([]);
    expect(queued()).toEqual([[1, ["follow"]]]);
    fireEvent.click(retry);
    await summary(1);
    expect(queued()).toEqual([]);
  });

  it("keeps only the one title of three that failed", async () => {
    queue(1, "follow");
    queue(2, "follow");
    queue(3, "follow");
    onPost = (payload) => (payload.tmdbId === 2 ? json({}, 503) : undefined);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    expect(screen.getByText("Дозбережено: 2")).toBeVisible();
    expect(queued()).toEqual([[2, ["follow"]]]);
    // Only the replay may resend it, so the journal does not keep it.
    expect(journal()).toEqual([]);
  });

  // Replaces «empties the queue on sign-out»: that wipe destroyed what had not
  // reached any account, including another person's.
  it("erases nothing on sign-out or when the session expires", async () => {
    render(<GuestSaveNotice />);
    await signIn();
    queue(1, "follow");
    await expireSession();
    expect(queued()).toHaveLength(1);
    await signOut();
    expect(queued()).toEqual([[1, ["follow"]]]);
  });

  it("keeps an unanswered queue for the guest after sign-out", async () => {
    vi.useFakeTimers({ now: Date.now() - 2 * DAY, toFake: ["Date"] });
    queue(1, "follow");
    vi.useRealTimers();
    render(<GuestSaveNotice />);
    await signIn();
    await screen.findByRole("button", { name: "Додати" });
    await signOut();
    expect(posts).toEqual([]);
    expect(queued()).toEqual([[1, ["follow"]]]);
    expect(screen.getByRole("status")).toHaveTextContent("Фільмів і серіалів: 1");
  });

  it("hides a failed replay from the guest and finishes it for the owner, once", async () => {
    queue(1, "follow");
    queue(2, "watchlist");
    onPost = ({ tmdbId }) => (tmdbId === 2 ? json({}, 503) : undefined);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    await signOut();
    // What did arrive is gone from the queue; the rest is the account's.
    expect(queued()).toEqual([[2, ["watchlist"]]]);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    onPost = () => undefined;
    posts = [];
    await signIn();
    await summary(1);
    expect(posted()).toEqual([[2, "watchlist"]]);
    expect(queued()).toEqual([]);
    await signOut();
    await signIn();
    await act(async () => undefined);
    expect(posts).toHaveLength(1);
  });

  it("does not resend what arrived while the answer was lost", async () => {
    queue(1, "follow");
    onPost = ({ tmdbId }) => {
      server.set(tmdbId, ["follow"]);
      return json({}, 503);
    };
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    await signOut();
    posts = [];
    await signIn();
    await waitFor(() => expect(queued()).toEqual([]));
    expect(posts).toEqual([]);
  });

  it("keeps the first account's queue while a second comes and goes", async () => {
    queue(1, "follow");
    onPost = () => json({}, 503);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    await signOut();

    onPost = () => undefined;
    posts = [];
    queue(2, "watchlist");
    await signIn("other", "other-token");
    await summary(1);
    expect(posted()).toEqual([[2, "watchlist"]]);
    await signOut();
    expect(queued()).toEqual([[1, ["follow"]]]);

    posts = [];
    server.clear();
    await signIn();
    await summary(1);
    expect(posted()).toEqual([[1, "follow"]]);
    expect(queued()).toEqual([]);
  });

  it("«Прибрати» of a second account leaves the first one's queue", async () => {
    queue(1, "follow");
    claimGuestSaves("viewer");
    vi.useFakeTimers({ now: Date.now() - 2 * DAY, toFake: ["Date"] });
    queue(2, "follow");
    vi.useRealTimers();
    render(<GuestSaveNotice />);
    await signIn("other", "other-token");
    expect(await screen.findByText("Фільм 2")).toBeVisible();
    expect(screen.queryByText("Фільм 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Прибрати" }));
    expect(queued()).toEqual([[1, ["follow"]]]);
  });

  it("sends a title once when the owner's queue and a guest's save meet", async () => {
    queue(1, "watchlist");
    claimGuestSaves("viewer");
    queue(1, "watchlist");
    render(<GuestSaveNotice />);
    await signIn();
    await summary(1);
    expect(posted()).toEqual([[1, "watchlist"]]);
    expect(queued()).toEqual([]);
  });

  it("stops when the account changes in the middle", async () => {
    queue(1, "follow");
    queue(2, "follow");
    const first = gate();
    onPost = () => first.wait;
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(posts).toHaveLength(1));
    // Another account takes over without a sign-out, as after an expired session.
    await signIn("other", "other-token");
    await act(async () => first.open());
    await act(async () => undefined);
    const firstAccount = fetchMock.mock.calls.filter(
      ([, init]) =>
        init?.method === "POST" &&
        new Headers(init.headers).get("authorization") === "Bearer token",
    );
    expect(firstAccount).toHaveLength(1);
    // The old run does not even start a write for the account that left.
    expect(
      useSavedWrites
        .getState()
        .writes.filter((entry) => entry.userId === "viewer"),
    ).toEqual([]);
  });

  it("drops a queued verdict the person overrules while an earlier item is sent", async () => {
    queue(1, "follow");
    queue(2, "watched");
    const first = gate();
    onPost = (payload) => (payload.tmdbId === 1 ? first.wait : undefined);
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(posts).toHaveLength(1));
    let own!: Promise<void>;
    act(() => {
      own = createSavedRemote("viewer", { ...film(2), listType: "favorite" });
    });
    expect(queued()).toEqual([[1, ["follow"]]]);
    await act(async () => first.open());
    await act(() => own);
    await summary(1);
    expect(posted()).toEqual([
      [1, "follow"],
      [2, "favorite"],
    ]);
  });

  it("does the same when the click comes while the fresh list is loading", async () => {
    queue(2, "watched");
    const fresh = gate();
    onGet = (call) => (call === 2 ? fresh.wait : undefined);
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(gets).toBe(2));
    await act(() =>
      createSavedRemote("viewer", { ...film(2), listType: "favorite" }),
    );
    await act(async () => fresh.open());
    expect(posted()).toEqual([[2, "favorite"]]);
    expect(queued()).toEqual([]);
  });

  it("trusts the fresh list over the first one", async () => {
    queue(2, "watched");
    onGet = (call) => {
      if (call !== 2) return;
      server.set(2, ["disliked"]); // saved on another device
      return list();
    };
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(queued()).toEqual([]));
    expect(posts).toEqual([]);
  });

  it("does not send a verdict when its fresh list fails", async () => {
    queue(2, "watched");
    onGet = (call) => (call === 2 ? json({}, 500) : undefined);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    expect(posts).toEqual([]);
    expect(queued()).toEqual([[2, ["watched"]]]);
  });

  it("forgets a list once the journal retry is confirmed, and never brings it back", async () => {
    const view = render(<GuestSaveNotice />);
    await signIn();
    queue(1, "follow");
    await failOwnSave(1, "follow");
    await act(() => retrySavedWrite(journal()[0].id));
    expect(queued()).toEqual([]);

    await act(() => removeSavedRemote("viewer", film(1), "Фільм 1"));
    server.delete(1);
    view.unmount();
    render(<GuestSaveNotice />);
    await act(async () => undefined);
    expect(posts).toHaveLength(2);
  });

  it("keeps the entry when the retry fails again", async () => {
    render(<GuestSaveNotice />);
    await signIn();
    queue(1, "follow");
    await failOwnSave(1, "follow");
    onPost = () => json({}, 503);
    await act(() =>
      expect(retrySavedWrite(journal()[0].id)).rejects.toThrow(),
    );
    expect(queued()).toEqual([[1, ["follow"]]]);
    expect(journal()).toMatchObject([{ status: "error" }]);
    // One failure, one notice: the journal's.
    expect(
      screen.queryByRole("button", { name: "Повторити дозбереження" }),
    ).not.toBeInTheDocument();
  });

  it("does not take a superseded journal entry for a success", async () => {
    render(<GuestSaveNotice />);
    await signIn();
    queue(1, "follow");
    await failOwnSave(1, "follow");
    // The same key again: the old entry leaves and a new one takes its place.
    await failOwnSave(1, "follow");
    expect(queued()).toEqual([[1, ["follow"]]]);
  });

  it("does not resend a failed verdict over a newer choice", async () => {
    queue(2, "watched");
    onPost = () => (posts.length === 1 ? json({}, 503) : undefined);
    render(<GuestSaveNotice />);
    await signIn();
    const retry = await retryButton();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Ще не дозбережено: 1",
    );
    expect(journal()).toEqual([]);
    server.set(2, ["disliked"]); // rated on another device
    fireEvent.click(retry);
    await waitFor(() => expect(queued()).toEqual([]));
    expect(posted()).toEqual([[2, "watched"]]);
  });

  it("does not offer a replay write in the journal after a reload", async () => {
    queue(2, "watched");
    const first = gate();
    onPost = () => first.wait;
    const view = render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(posts).toHaveLength(1));
    view.unmount();
    // The page dies with the request in flight: only sessionStorage survives.
    useSavedWrites.setState({ writes: [], hydrated: false });
    hydrateSavedWrites();
    const restored = journal();
    // Let the request end, so that it does not hold up the title's queue.
    await act(async () => first.open());
    expect(restored).toEqual([]);
  });

  it("still shows a replay failure next to the person's own failed save", async () => {
    render(<GuestSaveNotice />);
    await signIn();
    await failOwnSave(2, "favorite");
    await signOut();
    queue(1, "follow");
    queue(2, "watched");
    onPost = () => json({}, 503);
    await signIn();
    await retryButton();
    expect(journal()).toMatchObject([
      { status: "error", operation: { payload: { listType: "favorite" } } },
    ]);
  });

  // Was «asks a second account»: there is nothing to ask, the queue is not its.
  it("neither asks a second account nor hands it the first one's queue", async () => {
    queue(1, "follow");
    onPost = () => json({}, 503);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    await expireSession();

    onPost = () => undefined;
    posts = [];
    await signIn("other", "other-token");
    await act(async () => undefined);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(posts).toEqual([]);
    expect(queued()).toEqual([[1, ["follow"]]]);
  });

  it("leaves another account's queue alone whatever this one saves or removes", async () => {
    queue(1, "follow");
    queue(2, "watched");
    onPost = () => json({}, 503);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    await expireSession();
    onPost = () => undefined;
    await signIn("other", "other-token");

    await act(() => removeSavedRemote("other", film(1), "Фільм 1"));
    await act(() =>
      createSavedRemote("other", { ...film(2), listType: "favorite" }),
    );
    await act(() =>
      createSavedRemote("other", { ...film(1), listType: "follow" }),
    );
    expect(queued()).toEqual([
      [1, ["follow"]],
      [2, ["watched"]],
    ]);
  });

  // Was «stops and asks»: another account can no longer take over a replay.
  it("goes on when another tab signs in to another account", async () => {
    queue(1, "follow");
    queue(2, "follow");
    const first = gate();
    onPost = () => first.wait;
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() => expect(posts).toHaveLength(1));
    act(() => claimGuestSaves("other"));
    onPost = () => undefined;
    await act(async () => first.open());
    await summary(2);
    expect(queued()).toEqual([]);
  });

  it("shows a replay failure beside the journal's error for another list", async () => {
    render(<GuestSaveNotice />);
    await signIn();
    await failOwnSave(1, "favorite");
    await signOut();
    queue(1, "follow");
    onPost = () => json({}, 503);
    await signIn();
    await retryButton();
  });

  it("goes on by itself for the same account after its session expired", async () => {
    queue(1, "follow");
    onPost = () => json({}, 503);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    await expireSession();
    onPost = () => undefined;
    await signIn("viewer", "new-token");
    await summary(1);
    expect(queued()).toEqual([]);
  });

  it("drops a failed title the person removes without retrying", async () => {
    queue(1, "follow");
    onPost = () => json({}, 503);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    await act(() => removeSavedRemote("viewer", film(1), "Фільм 1"));
    expect(queued()).toEqual([]);
  });

  it("leaves the journal's unconfirmed verdict alone", async () => {
    onPost = () => json({}, 503);
    render(<GuestSaveNotice />);
    await signIn();
    await act(() =>
      expect(
        createSavedRemote("viewer", { ...film(2), listType: "favorite" }),
      ).rejects.toThrow(),
    );
    await signOut();
    queue(2, "watched");
    posts = [];
    await signIn();
    await waitFor(() => expect(gets).toBe(2));
    await act(async () => undefined);
    expect(posts).toEqual([]);
    expect(queued()).toEqual([[2, ["watched"]]]);
    expect(useSavedWrites.getState().writes).toMatchObject([
      { status: "error", operation: { payload: { listType: "favorite" } } },
    ]);
  });
});

it("does not offer a new account on the page that confirms one", async () => {
  pathname = "/auth/verify";
  queue(1, "watchlist");
  await boot();
  render(<GuestSaveNotice />);
  expect(screen.queryByRole("button", { name: "Створити акаунт" })).toBeNull();
  cleanup();

  pathname = "/search";
  render(<GuestSaveNotice />);
  expect(
    screen.getByRole("button", { name: "Створити акаунт" }),
  ).toBeInTheDocument();
});

it("keeps off the controls of a game, and comes back after it", async () => {
  pathname = "/games/frame";
  queue(1, "watchlist");
  await boot();
  render(<GuestSaveNotice />);
  expect(screen.queryByRole("button", { name: "Створити акаунт" })).toBeNull();
  cleanup();

  pathname = "/search";
  render(<GuestSaveNotice />);
  expect(
    screen.getByRole("button", { name: "Створити акаунт" }),
  ).toBeInTheDocument();
});

describe("picks of «Обери три улюблені»", () => {
  const pick = (tmdbId: number) =>
    toggleTastePick({
      tmdbId,
      mediaType: "movie",
      title: `Фільм ${tmdbId}`,
    });
  const picked = () => readTastePicks().map((item) => item.tmdbId);
  const transfer = () => {
    syncTastePicks();
    return useTastePicks.getState().transfer;
  };

  it("go into the account as «Сподобалось», once", async () => {
    pick(1);
    pick(2);
    render(<GuestSaveNotice />);
    // Neither a notice nor a queued save before there is an account.
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(queued()).toEqual([]);

    await signIn();
    await summary(2);
    expect(posted()).toEqual([
      [1, "liked"],
      [2, "liked"],
    ]);
    expect(picked()).toEqual([]);
    expect(queued()).toEqual([]);
    expect(transfer()).toMatchObject({ state: "sent", userId: "viewer" });

    await signOut();
    // The mark of the sent picks stays; there are no picks to send again.
    expect(picked()).toEqual([]);
    expect(transfer()).toMatchObject({ state: "sent", userId: "viewer" });
    await signIn("second", "other");
    expect(posts).toHaveLength(2);
  });

  it("older than a day wait for a yes, and «Прибрати» drops them", async () => {
    vi.useFakeTimers({ now: Date.now() - 2 * DAY, toFake: ["Date"] });
    pick(1);
    vi.useRealTimers();
    render(<GuestSaveNotice />);
    await signIn();
    await screen.findByRole("button", { name: "Додати" });
    expect(posts).toEqual([]);
    expect(transfer()).toMatchObject({ state: "queued" });
    fireEvent.click(screen.getByRole("button", { name: "Прибрати" }));
    expect(queued()).toEqual([]);
    expect(localStorage.getItem(TASTE_PICKS_KEY)).toBeNull();
  });

  // Was «asks about both»: the other account's title is no longer offered, and
  // the fresh pick is nobody's, so it goes in like any fresh guest choice.
  it("go into a second account without the first one's queue", async () => {
    queue(9, "follow");
    claimGuestSaves("viewer");
    pick(1);
    render(<GuestSaveNotice />);
    await signIn("second");
    await summary(1);
    expect(posted()).toEqual([[1, "liked"]]);
    expect(queued()).toEqual([[9, ["follow"]]]);
  });

  it("unanswered stay the guest's after sign-out", async () => {
    vi.useFakeTimers({ now: Date.now() - 2 * DAY, toFake: ["Date"] });
    pick(1);
    vi.useRealTimers();
    render(<GuestSaveNotice />);
    await signIn();
    await screen.findByRole("button", { name: "Додати" });
    await signOut();
    expect(queued()).toEqual([[1, ["liked"]]]);
    expect(transfer()).toMatchObject({ state: "queued", stale: true });
    // Still asked about, not sent, the next time.
    await signIn("second", "other");
    await screen.findByRole("button", { name: "Додати" });
    expect(posts).toEqual([]);
  });

  it("leave a verdict already queued or in the account", async () => {
    queue(1, "disliked");
    server.set(2, ["watched"]);
    pick(1);
    pick(2);
    render(<GuestSaveNotice />);
    await signIn();
    await summary(1);
    expect(posted()).toEqual([[1, "disliked"]]);
    expect(picked()).toEqual([]);
    expect(queued()).toEqual([]);
  });

  const oldPick = (tmdbId: number) => {
    vi.useFakeTimers({ now: Date.now() - 2 * DAY, toFake: ["Date"] });
    pick(tmdbId);
    vi.useRealTimers();
  };

  it("older than a day are asked about beside a fresh save, reload or not", async () => {
    oldPick(1);
    queue(9, "follow");
    const view = render(<GuestSaveNotice />);
    await signIn();
    await screen.findByRole("button", { name: "Додати" });
    view.unmount();

    render(<GuestSaveNotice />);
    await screen.findByRole("button", { name: "Додати" });
    expect(posts).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    await summary(2);
    expect(transfer()).toEqual(
      expect.not.objectContaining({ stale: true }),
    );
  });

  it("keep the mark of sent picks over a reload", async () => {
    pick(1);
    const view = render(<GuestSaveNotice />);
    await signIn();
    await summary(1);
    view.unmount();

    render(<GuestSaveNotice />);
    expect(transfer()).toMatchObject({ state: "sent", userId: "viewer" });
    expect(posts).toHaveLength(1);
  });

  const fillQueue = () => {
    for (let id = 101; id <= 150; id += 1) {
      queue(id, "follow");
      server.set(id, ["follow"]);
    }
  };

  it("follow in the same sign-in once a full queue has room", async () => {
    fillQueue();
    server.delete(101);
    pick(1);
    render(<GuestSaveNotice />);
    await signIn();
    await waitFor(() =>
      expect(posted()).toEqual([
        [101, "follow"],
        [1, "liked"],
      ]),
    );
    await waitFor(() => expect(queued()).toEqual([]));
    expect(picked()).toEqual([]);
    await signOut();
    expect(posts).toHaveLength(2);
  });

  it("that are old and did not fit are asked about when there is room", async () => {
    fillQueue();
    oldPick(1);
    render(<GuestSaveNotice />);
    await signIn();
    await screen.findByRole("button", { name: "Додати" });
    expect(posts).toEqual([]);
    expect(queued()).toEqual([[1, ["liked"]]]);
  });

  it("stay picked when the queue is full", async () => {
    for (let id = 101; id <= 150; id += 1) queue(id, "follow");
    pick(1);
    onPost = () => json({}, 503);
    render(<GuestSaveNotice />);
    await signIn();
    await retryButton();
    expect(picked()).toEqual([1]);
    expect(useGuestSaves.getState().limitReached).toBe(false);
    await signOut();
    expect(picked()).toEqual([1]);
  });
});
