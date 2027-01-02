import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TastePicker } from "./TastePicker";
import { TASTE_PICKS_KEY, useTastePicks } from "../store/tastePicks";
import { useGuestSaves } from "../../saved/store/guestSaves";
import { POSTER_GENRES } from "../utils/tastePicker";

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  push: vi.fn(),
  track: vi.fn(),
  auth: { user: null as null | { id: string }, isLoading: false },
}));
vi.mock("../../../shared/lib/analytics", () => ({ track: mocks.track }));
vi.mock("../../../shared/api/http", () => ({
  requestApi: mocks.request,
  webApi: {},
}));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ ...mocks.auth, accessToken: null }),
  fetchWithAuth: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

type Config = { url: string; params: Record<string, string | number> };
const ok = (payload: unknown) => ({ ok: true, status: 200, payload });
const failed = { ok: false, status: 500, payload: null };

const poster = (genre: string, page: number, n: number) => {
  const id = (POSTER_GENRES.indexOf(genre) + 1) * 100 + page * 10 + n;
  return {
    id,
    mediaType: "movie" as const,
    title: `${genre} ${page}.${n}`,
    year: String(1970 + (id % 50)),
    posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
  };
};
const title = (id: number) => ({
  id,
  mediaType: "movie",
  title: `Порада ${id}`,
  year: "2001",
});

let discover: (genre: string, page: number) => object;
let similar: (id: number) => object | Promise<object>;

beforeEach(() => {
  localStorage.clear();
  useTastePicks.setState({
    items: [],
    transfer: undefined,
    storageUnavailable: false,
    isRead: false,
  });
  useGuestSaves.setState({
    items: [],
    owner: undefined,
    storageUnavailable: false,
    isRead: false,
  });
  mocks.auth = { user: null, isLoading: false };
  discover = (genre, page) =>
    ok({
      results: [poster(genre, page, 1), poster(genre, page, 2)],
      page,
      hasMore: true,
    });
  similar = (id) =>
    ok({ items: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => title(id * 10 + n)) });
  mocks.track.mockReset();
  mocks.request.mockReset();
  mocks.request.mockImplementation(async ({ url, params }: Config) =>
    url === "/api/discover"
      ? discover(String(params.genres), Number(params.page))
      : similar(Number(params.tmdbId)),
  );
});

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TastePicker />
    </QueryClientProvider>,
  );
}

const posters = () =>
  screen
    .queryAllByRole("button")
    .filter((button) => button.hasAttribute("aria-pressed"));
const ready = () => waitFor(() => expect(posters()).toHaveLength(12));
const show = () =>
  screen.getByRole("button", { name: "Показати, що мені сподобається" });
const asked = () =>
  mocks.request.mock.calls.filter(
    ([config]) => (config as Config).url === "/api/recommendations/similar",
  );
const cards = () =>
  within(
    screen.getByRole("list", { name: "Тобі може сподобатись" }),
  ).getAllByRole("listitem");

describe("«Обери три улюблені»", () => {
  it("renders nothing for an account or while the session is restored", () => {
    mocks.auth = { user: { id: "u1" }, isLoading: false };
    expect(mount().container).toBeEmptyDOMElement();
    mocks.auth = { user: null, isLoading: true };
    expect(mount().container).toBeEmptyDOMElement();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it("requests known titles on every page and counts picks when changing posters", async () => {
    const year = new Date().getFullYear();
    discover = (genre, page) =>
      ok({
        results: [1, 2].map((n) => ({
          ...poster(genre, page, n),
          year: String(n === 1 ? year : 1995),
          voteCount: 9000 - n,
        })),
        page,
        hasMore: page === 1,
      });
    mount();
    await ready();
    const names = () => posters().map((button) => button.textContent);
    const recent = () => names().filter((name) => name?.endsWith(String(year)));
    expect(recent()).toHaveLength(3);
    const before = names();
    fireEvent.click(posters()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Показати інші" }));
    await waitFor(() => expect(names().join()).toContain(" 2."));
    expect(names().filter((name) => before.includes(name))).toEqual([before[0]]);
    expect(recent().length).toBeLessThanOrEqual(3);
    expect(mocks.request).toHaveBeenCalledTimes(POSTER_GENRES.length * 2);
    for (const [request] of mocks.request.mock.calls) {
      expect(request.params.known).toBe("1");
    }
  });

  it("keeps the allowed posters when the next page for older titles fails", async () => {
    discover = (genre, page) =>
      page === 1
        ? ok({
            results: [
              {
                ...poster(genre, page, 1),
                year: String(new Date().getFullYear()),
                voteCount: 5000,
              },
            ],
            page,
            hasMore: true,
          })
        : failed;
    mount();
    await waitFor(() => expect(posters()).toHaveLength(3));
    expect(mocks.request).toHaveBeenCalledTimes(POSTER_GENRES.length * 2);
  });

  it("fills the grid when an older server returns only recent titles", async () => {
    discover = (genre, page) =>
      ok({
        results: [{ ...poster(genre, page, 1), year: String(new Date().getFullYear()) }],
        page,
        hasMore: false,
      });
    mount();
    await ready();
    expect(mocks.request).toHaveBeenCalledTimes(POSTER_GENRES.length);
  });

  it("offers twelve posters and takes one to three of them", async () => {
    mount();
    await ready();
    expect(show()).toBeDisabled();
    expect(screen.getByText("Без реєстрації")).toBeInTheDocument();

    const [first, second, third, fourth] = posters();
    for (const button of [first, second, third]) fireEvent.click(button);
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("3 із 3", { exact: false })).toHaveTextContent(
      "Обрано 3 із 3",
    );
    expect(fourth).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(fourth);
    expect(fourth).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/зніми один з обраних/)).toBeInTheDocument();

    fireEvent.click(first);
    expect(first).toHaveAttribute("aria-pressed", "false");
    expect(fourth).not.toHaveAttribute("aria-disabled");
    // Native buttons: Enter and Space work, and each is a Tab stop.
    expect(first.tagName).toBe("BUTTON");
    expect(first).toHaveAttribute("type", "button");
    expect(first).not.toHaveAttribute("tabindex");
    expect(asked()).toHaveLength(0);
  });

  it("keeps the picked ones and changes the rest on «Показати інші»", async () => {
    mount();
    await ready();
    const names = () => posters().map((button) => button.textContent);
    const before = names();
    fireEvent.click(posters()[4]);
    fireEvent.click(screen.getByRole("button", { name: "Показати інші" }));
    await waitFor(() => expect(names()[0]).not.toBe(before[0]));
    const after = names();
    expect(after[4]).toBe(before[4]);
    expect(
      after.filter((name) => before.includes(name)),
    ).toEqual([before[4]]);

    // The first page is used up: the next one is asked for.
    fireEvent.click(screen.getByRole("button", { name: "Показати інші" }));
    await waitFor(() =>
      expect(names().join()).toContain(" 2."),
    );
    expect(names()[4]).toBe(before[4]);
  });

  it("shows the picks of an earlier visit as pressed", async () => {
    localStorage.setItem(
      TASTE_PICKS_KEY,
      JSON.stringify({
        v: 1,
        items: [
          { tmdbId: 5, mediaType: "tv", title: "Давній вибір", at: Date.now() },
        ],
      }),
    );
    mount();
    await ready();
    expect(
      screen.getByRole("button", { name: "Давній вибір" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(show()).toBeEnabled();
  });

  it("advises up to twelve, without picked and saved, and says why", async () => {
    const chosenSimilar: number[] = [];
    mount();
    await ready();
    const [first, second] = posters();
    const names = [first, second].map(
      (button) => button.querySelector(".taste-picker__title")!.textContent,
    );
    fireEvent.click(first);
    fireEvent.click(second);
    const ids = useTastePicks.getState().items.map((item) => item.tmdbId);
    // The second pick's first advice is saved, its second is the first pick.
    useGuestSaves.setState({ isRead: false });
    localStorage.setItem(
      "dropdate:guest-saves:v1",
      JSON.stringify({
        v: 1,
        items: [
          {
            tmdbId: ids[1] * 10 + 1,
            mediaType: "movie",
            title: "Збережене",
            status: "released",
            nextRelease: "",
            listTypes: ["watchlist"],
            at: Date.now(),
          },
        ],
      }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    const { syncGuestSaves } = await import("../../saved/store/guestSaves");
    syncGuestSaves();
    similar = (id) => {
      chosenSimilar.push(id);
      return ok({
        items: [1, 2, 3, 4, 5, 6, 7, 8]
          .map((n) => title(id * 10 + n))
          .concat({ ...title(ids[0]), title: "Уже обране" }),
      });
    };
    fireEvent.click(show());
    const heading = await screen.findByRole("heading", {
      name: "Тобі може сподобатись",
    });
    await waitFor(() => expect(cards()).toHaveLength(12));
    expect(heading).toHaveFocus();
    expect(chosenSimilar.sort()).toEqual([...ids].sort());
    expect(screen.queryByText(`Порада ${ids[1] * 10 + 1}`)).toBeNull();
    expect(screen.queryByText("Уже обране")).toBeNull();
    expect(cards()[0]).toHaveTextContent(`Бо тобі подобається «${names[0]}»`);
    // The second pick's first advice is saved, so its second one comes next.
    expect(cards()[2]).toHaveTextContent(`Бо тобі подобається «${names[1]}»`);

    // A card saved here stays where it is and shows its list.
    const card = cards()[0];
    fireEvent.click(
      within(card).getByRole("button", { name: "+ У список" }),
    );
    fireEvent.click(
      within(card).getByRole("button", { name: "Хочу подивитись" }),
    );
    await waitFor(() => expect(card).toHaveTextContent("Списки · 1"));
    expect(cards()).toHaveLength(12);
    expect(cards()[0]).toBe(card);

    // A changed choice makes the advice out of date.
    fireEvent.click(second);
    expect(
      screen.queryByRole("heading", { name: "Тобі може сподобатись" }),
    ).toBeNull();
  });

  it("does not let a late answer replace a changed choice", async () => {
    let answer!: (value: object) => void;
    similar = () => new Promise<object>((resolve) => (answer = resolve));
    mount();
    await ready();
    fireEvent.click(posters()[0]);
    fireEvent.click(show());
    // Said by the region that was there before the text.
    await waitFor(() =>
      expect(screen.getAllByRole("status")[0]).toHaveTextContent(
        "Шукаємо поради…",
      ),
    );
    fireEvent.click(show());
    expect(asked()).toHaveLength(1);
    fireEvent.click(posters()[1]);
    answer(ok({ items: [title(1)] }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText("Порада 1")).toBeNull();
  });

  it("offers another try when no advice came, and shows what did", async () => {
    mount();
    await ready();
    fireEvent.click(posters()[0]);
    fireEvent.click(posters()[1]);
    similar = () => failed;
    fireEvent.click(show());
    expect(
      await screen.findByText("Не вдалося завантажити поради."),
    ).toBeInTheDocument();

    const [kept] = useTastePicks.getState().items;
    similar = (id) =>
      id === kept.tmdbId ? ok({ items: [title(1)] }) : failed;
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
    expect(await screen.findByText("Порада 1")).toBeInTheDocument();
    expect(
      screen.getByText("Не для всього обраного вдалося отримати поради."),
    ).toBeInTheDocument();
    expect(screen.getByText(/Порад поки мало/)).toBeInTheDocument();

    similar = (id) => ok({ items: [title(id), title(id + 1000)] });
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
    await waitFor(() =>
      expect(screen.queryByText(/Не для всього/)).toBeNull(),
    );
  });

  it("says that there is no advice and leads back to the choice", async () => {
    similar = () => ok({ items: null });
    mount();
    await ready();
    fireEvent.click(posters()[0]);
    fireEvent.click(show());
    expect(
      await screen.findByText(/Нових порад під такий вибір поки немає/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Змінити вибір" }));
    expect(
      screen.getByRole("heading", { name: "Обери три улюблені" }),
    ).toHaveFocus();
    expect(screen.queryByText(/Нових порад/)).toBeNull();
  });

  const events = (name: string) =>
    mocks.track.mock.calls.filter(([event]) => event === name);
  const taste = () =>
    mocks.track.mock.calls.filter(([event]) => String(event).startsWith("taste_"));

  it("counts the first pick once and each shown advice once, without titles", async () => {
    mount();
    await ready();
    const [first, second] = posters();
    fireEvent.click(first);
    fireEvent.click(first);
    fireEvent.click(first);
    fireEvent.click(second);
    expect(taste()).toEqual([["taste_picks_started", { surface: "guest_home" }]]);

    fireEvent.click(show());
    await waitFor(() => expect(cards()).toHaveLength(12));
    fireEvent.click(show());
    const card = cards()[0];
    fireEvent.click(within(card).getByRole("button", { name: "+ У список" }));
    fireEvent.click(
      within(card).getByRole("button", { name: "Хочу подивитись" }),
    );
    await waitFor(() => expect(card).toHaveTextContent("Списки · 1"));
    expect(events("taste_picks_shown")).toEqual([
      ["taste_picks_shown", { surface: "guest_home", count: 12 }],
    ]);

    // A changed choice asked again is a new request.
    fireEvent.click(second);
    fireEvent.click(show());
    await waitFor(() => expect(events("taste_picks_shown")).toHaveLength(2));
    expect(events("taste_picks_started")).toHaveLength(1);
  });

  it("counts advice after a failed try, not on an error or a completed partial one", async () => {
    mount();
    await ready();
    fireEvent.click(posters()[0]);
    fireEvent.click(posters()[1]);
    similar = () => failed;
    fireEvent.click(show());
    await screen.findByText("Не вдалося завантажити поради.");
    expect(events("taste_picks_shown")).toHaveLength(0);

    const [kept] = useTastePicks.getState().items;
    similar = (id) =>
      id === kept.tmdbId ? ok({ items: [title(1)] }) : failed;
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
    await screen.findByText("Порада 1");
    similar = (id) => ok({ items: [title(id), title(id + 1000)] });
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
    await waitFor(() =>
      expect(screen.queryByText(/Не для всього/)).toBeNull(),
    );
    expect(events("taste_picks_shown")).toEqual([
      ["taste_picks_shown", { surface: "guest_home", count: 1 }],
    ]);
  });

  it("counts no advice when there is none", async () => {
    similar = () => ok({ items: null });
    mount();
    await ready();
    fireEvent.click(posters()[0]);
    fireEvent.click(show());
    await screen.findByText(/Нових порад під такий вибір поки немає/);
    expect(events("taste_picks_shown")).toHaveLength(0);
  });

  it("offers another try when no posters came", async () => {
    const works = discover;
    discover = () => failed;
    mount();
    expect(
      await screen.findByText("Не вдалося завантажити постери."),
    ).toBeInTheDocument();
    discover = works;
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
    await ready();
  });

  it("shows what came when some genres fail", async () => {
    const works = discover;
    discover = (genre, page) =>
      genre === "horror" ? failed : works(genre, page);
    mount();
    await ready();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
