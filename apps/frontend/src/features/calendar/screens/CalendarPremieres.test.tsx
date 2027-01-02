import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  queueGuestSave,
  readGuestSaves,
  useGuestSaves,
} from "../../saved/store/guestSaves";
import { useSavedStore } from "../../saved/store/savedStore";
import { HomeCalendar } from "../../home/components/HomeCalendar";
import { CalendarScreen } from "./CalendarScreen";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  query: "",
  replace: vi.fn(),
  saved: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  premieres: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock("../../../widgets/Header", () => ({ Header: () => null }));
vi.mock("../../../shared/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({
    user: mocks.user,
    accessToken: mocks.user ? "test" : null,
    isLoading: false,
  }),
  fetchWithAuth: async () => Response.json({ items: [] }),
}));
vi.mock("../../saved/api/savedApi", () => ({
  fetchSavedRemote: mocks.saved,
  createSavedRemote: mocks.save,
  removeSavedRemote: mocks.remove,
  patchSavedStatsRemote: vi.fn(),
  bulkRefreshSaved: vi.fn(),
}));

const film = {
  id: 7,
  mediaType: "movie",
  title: "Прем’єра",
  releaseDate: "2027-01-15",
  posterUrl: "",
  popularity: 5,
};
const season = {
  ...film,
  id: 8,
  mediaType: "tv",
  title: "Серіал року",
  season: 3,
};
const answer = (items: unknown[], extra = {}) => async () =>
  Response.json({ items, ...extra });

let phone = false;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 12, 12) });
  phone = false;
  vi.stubGlobal("matchMedia", () => ({
    matches: phone,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  mocks.user = null;
  mocks.query = "";
  mocks.saved.mockResolvedValue([]);
  mocks.premieres.mockImplementation(answer([film, season]));
  // The wake-aware request also probes /api/health after a 503.
  vi.stubGlobal("fetch", (url: string) =>
    url.startsWith("/api/premieres")
      ? mocks.premieres(url)
      : Promise.resolve(Response.json({ status: "ok" })),
  );
  localStorage.clear();
  useGuestSaves.setState({ items: [], owner: undefined, isRead: false });
  useSavedStore.setState({ saved: [], isReady: false });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function show(node: ReactNode = <CalendarScreen />) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}

const pressed = (name: string) =>
  screen.getByRole("button", { name }).getAttribute("aria-pressed");

it("opens on all premieres for a guest and writes the choice to the address", async () => {
  show();

  expect((await screen.findAllByText("Прем’єра")).length).toBeGreaterThan(0);
  expect(pressed("Усі прем’єри")).toBe("true");
  expect(mocks.premieres).toHaveBeenCalledWith(
    "/api/premieres?from=2026-12-28&to=2027-01-31&type=all",
  );
  fireEvent.click(screen.getByRole("button", { name: "Мої" }));
  expect(mocks.replace).toHaveBeenCalledWith("/calendar?view=my", {
    scroll: false,
  });
});

it("opens on «Мої» for an account with subscriptions, unless the address says else", async () => {
  mocks.user = { id: "u1" };
  mocks.saved.mockResolvedValue([
    {
      id: "tmdb:1:movie",
      tmdbId: 1,
      mediaType: "movie",
      title: "Моє кіно",
      type: "movie",
      status: "upcoming",
      nextRelease: "2027-01-20",
      source: "tmdb",
      listTypes: ["follow"],
    },
  ]);
  show();
  expect((await screen.findAllByText("Моє кіно")).length).toBeGreaterThan(0);
  expect(pressed("Мої")).toBe("true");
  cleanup();

  mocks.query = "view=all";
  show();
  expect((await screen.findAllByText("Прем’єра")).length).toBeGreaterThan(0);
  expect(pressed("Усі прем’єри")).toBe("true");
});

it("lets «Усі» work when the account's list cannot be loaded, and offers a retry", async () => {
  mocks.user = { id: "u1" };
  mocks.saved.mockRejectedValue(new Error("500"));
  mocks.query = "view=my";
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <CalendarScreen />
    </QueryClientProvider>,
  );

  expect(
    await screen.findByText("Не вдалося завантажити твій список"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Календар поки порожній")).toBeNull();
  mocks.saved.mockResolvedValue([]);
  fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
  expect(
    await screen.findByText("Календар поки порожній"),
  ).toBeInTheDocument();
});

it("shows a failure with a retry, not an empty period", async () => {
  mocks.premieres.mockImplementation(async () =>
    Response.json({}, { status: 503 }),
  );
  show();

  const retry = await screen.findByRole("button", { name: "Спробувати ще" });
  expect(screen.queryByText(/прем'єр не знайдено/)).toBeNull();
  mocks.premieres.mockImplementation(answer([film]));
  fireEvent.click(retry);
  expect((await screen.findAllByText("Прем’єра")).length).toBeGreaterThan(0);
  await waitFor(() =>
    expect(document.activeElement).toHaveClass("calendar-results"),
  );
});

it("says the list is unavailable on a server without premieres", async () => {
  mocks.premieres.mockImplementation(async () =>
    Response.json({}, { status: 404 }),
  );
  show();

  expect(
    await screen.findByText("Список прем’єр поки недоступний"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Спробувати ще" })).toBeNull();
  expect(mocks.premieres).toHaveBeenCalledTimes(1);
});

it("says that a partial list is not whole", async () => {
  mocks.premieres.mockImplementation(answer([], { partial: true }));
  show();

  expect(await screen.findByText("Показано не все.")).toBeInTheDocument();
  expect(screen.queryByText(/не знайдено|релізів у цьому/)).toBeNull();
});

it("asks nothing for a period the server does not answer", async () => {
  show();
  await screen.findAllByText("Прем’єра");
  for (let month = 0; month < 3; month += 1) {
    fireEvent.click(
      screen.getByRole("button", { name: "Попередній період" }),
    );
  }

  expect(
    screen.getByText("Прем’єр за цей період не показуємо"),
  ).toBeInTheDocument();
  expect(
    mocks.premieres.mock.calls.some(([url]) => url.includes("2026-10")),
  ).toBe(false);
});

it("lists the days on a phone and saves a guest's reminder", async () => {
  phone = true;
  show();

  const title = await screen.findByText("Серіал року");
  expect(screen.getByRole("tab", { name: "Тиждень" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    screen.getByText("Без акаунта дата лише в цьому браузері."),
  ).toBeInTheDocument();
  expect(mocks.premieres).toHaveBeenCalledWith(
    "/api/premieres?from=2027-01-12&to=2027-01-18&type=all",
  );
  const row = title.closest("li")!;
  expect(within(row).getByText("Сезон 3")).toBeInTheDocument();
  expect(screen.getByText(/Сьогодні тут тихо/)).toBeInTheDocument();
  expect(document.querySelector(".calendar-month")).toBeNull();

  const button = within(row).getByRole("button", {
    name: "Нагадати: Серіал року",
  });
  await waitFor(() => expect(button).toBeEnabled());
  button.focus();
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(button, { detail: 2 });
  expect(readGuestSaves()).toHaveLength(1);
  expect(readGuestSaves()[0].listTypes).toEqual(["follow"]);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Збережено в цьому браузері. З акаунтом нагадування з’явиться під дзвіночком на сайті.",
  );
  expect(screen.getByRole("button", { name: "Створити акаунт" })).toBeEnabled();
  fireEvent.click(screen.getByText("Інший список"));
  const dialog = screen.getByRole("dialog", {
    name: "Додати у список: Серіал року",
  });
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Хочу подивитись" }),
  );

  expect(readGuestSaves()).toMatchObject([
    {
      tmdbId: 8,
      mediaType: "tv",
      nextRelease: "2027-01-15",
      status: "upcoming",
      listTypes: ["follow", "watchlist"],
    },
  ]);
  expect(within(row).getByText("У твоєму списку")).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(button).toHaveFocus();
  expect(button).toHaveAccessibleName("Збережено: Серіал року");
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-pressed", "false");
  expect(readGuestSaves()[0].listTypes).toEqual(["watchlist"]);
});

it.each([
  ["2026-02-01", "2027-01-15"],
  ["2027-01-13", "2027-01-13"],
])("a reminder on a title saved with %s leaves %s", async (before, after) => {
  phone = true;
  mocks.query = "view=all";
  const title = { tmdbId: 8, mediaType: "tv" as const, title: "Серіал року" };
  queueGuestSave({ ...title, status: "released", nextRelease: before }, [
    "watched",
  ]);
  show();
  const row = (await screen.findByText("Серіал року")).closest("li")!;
  fireEvent.click(await within(row).findByRole("button", { name: /^Нагадати/ }));
  expect(readGuestSaves()[0].listTypes).toEqual(["watched", "follow"]);
  fireEvent.click(screen.getByText("Інший список"));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent(/лише для списку «Підписка»/);

  expect(readGuestSaves()[0].nextRelease).toBe(after);
  fireEvent.click(within(dialog).getByRole("button", { name: "Готово" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps the person's mode choice on a phone after switching to month", async () => {
  phone = true;
  show();

  await screen.findByText("Прем’єра");
  expect(screen.getByRole("tab", { name: "Тиждень" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  fireEvent.click(screen.getByRole("tab", { name: "Місяць" }));
  expect(screen.getByRole("tab", { name: "Місяць" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await waitFor(() =>
    expect(mocks.premieres).toHaveBeenCalledWith(
      "/api/premieres?from=2026-12-28&to=2027-01-31&type=all",
    ),
  );
});

it("shows up to three premieres per day on a phone and expands the rest", async () => {
  phone = true;
  const friday = Array.from({ length: 5 }, (_, index) => ({
    ...film,
    id: 100 + index,
    title: `Фільм ${index + 1}`,
    releaseDate: "2027-01-15",
  }));
  const saturday = [
    { ...film, id: 201, title: "Субота 1", releaseDate: "2027-01-16" },
    { ...film, id: 202, title: "Субота 2", releaseDate: "2027-01-16" },
  ];
  mocks.premieres.mockImplementation(answer([...friday, ...saturday]));
  show();

  expect(await screen.findByText("Фільм 1")).toBeInTheDocument();
  expect(screen.getByText("Фільм 2")).toBeInTheDocument();
  expect(screen.getByText("Фільм 3")).toBeInTheDocument();
  expect(screen.queryByText("Фільм 4")).toBeNull();
  expect(screen.queryByText("Фільм 5")).toBeNull();
  expect(screen.getByText("Субота 1")).toBeInTheDocument();
  expect(screen.getByText("Субота 2")).toBeInTheDocument();

  const more = screen.getByRole("button", { name: "Ще 2" });
  expect(more).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(more);

  expect(screen.getByText("Фільм 4")).toBeInTheDocument();
  expect(screen.getByText("Фільм 5")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Ще 2" })).toBeNull();
});

it.each([false, true])("rolls back a refused follow change (active %s)", async (active) => {
  mocks.user = { id: "u1" };
  mocks.query = "view=all";
  phone = true;
  mocks.saved.mockResolvedValue([{
    id: "tmdb:8:tv",
    tmdbId: 8,
    mediaType: "tv",
    title: season.title,
    type: "series",
    status: "upcoming",
    nextRelease: "2027-01-15",
    source: "tmdb",
    listTypes: active ? ["watchlist", "follow"] : ["watchlist"],
  }]);
  const request = active ? mocks.remove : mocks.save;
  request.mockRejectedValueOnce(new Error("refused"));
  show();
  const row = (await screen.findByText(season.title)).closest("li")!;
  const button = await within(row).findByRole("button", {
    name: active ? /^Нагадаємо/ : /^Нагадати/,
  });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button, { detail: 1 });
  fireEvent.click(button, { detail: 2 });
  expect(button).toHaveAttribute("aria-pressed", String(!active));
  await screen.findByText(/Не вдалося змінити нагадування/);
  expect(request).toHaveBeenCalledTimes(1);
  expect(button).toHaveAttribute("aria-pressed", String(active));
  expect(useSavedStore.getState().saved[0].listTypes).toEqual(
    active ? ["watchlist", "follow"] : ["watchlist"],
  );
  expect(screen.queryByText("Створити акаунт")).toBeNull();
});

it("queues a separate second press during a slow account save", async () => {
  mocks.user = { id: "u1" };
  mocks.query = "view=all";
  phone = true;
  mocks.saved.mockResolvedValue([]);
  let finish!: () => void;
  mocks.save.mockReturnValueOnce(new Promise<void>((resolve) => {
    finish = resolve;
  }));
  show();
  const row = (await screen.findByText(season.title)).closest("li")!;
  const button = await within(row).findByRole("button", { name: /^Нагадати/ });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button, { detail: 1 });
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
  fireEvent.click(button, { detail: 1 });
  expect(mocks.remove).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledTimes(1));
  expect(button).toHaveAttribute("aria-pressed", "false");
});

it("reads a legacy subscription and removes the last list", async () => {
  mocks.user = { id: "u1" };
  mocks.query = "view=all";
  phone = true;
  mocks.saved.mockResolvedValue([{
    id: "tmdb:8:tv",
    tmdbId: season.id,
    mediaType: "tv",
    title: season.title,
    type: "series",
    status: "upcoming",
    nextRelease: "2027-01-15",
    source: "tmdb",
  }]);
  mocks.remove.mockResolvedValueOnce(undefined);
  show();
  const row = (await screen.findByText(season.title)).closest("li")!;
  const button = await within(row).findByRole("button", { name: /^Нагадаємо/ });
  expect(button).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button);
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledTimes(1));
  expect(button).toHaveAttribute("aria-pressed", "false");
  expect(useSavedStore.getState().saved).toEqual([]);
});

it("an account's title takes the premiere's date at once", async () => {
  mocks.user = { id: "u1" };
  mocks.query = "view=all";
  mocks.saved.mockResolvedValue([
    {
      id: "tmdb:8:tv",
      tmdbId: 8,
      mediaType: "tv",
      title: "Серіал року",
      type: "series",
      status: "released",
      nextRelease: "2026-02-01",
      source: "tmdb",
      listTypes: ["watched"],
    },
  ]);
  phone = true;
  show();
  const row = (await screen.findByText("Серіал року")).closest("li")!;
  fireEvent.click(await within(row).findByRole("button", { name: /^Нагадати/ }));

  expect(useSavedStore.getState().saved[0]).toMatchObject({
    nextRelease: "2027-01-15",
    status: "upcoming",
  });
});

it("fills an empty home week with premieres, two a day", async () => {
  mocks.premieres.mockImplementation(
    answer([film, season, { ...film, id: 9, title: "Третій" }]),
  );
  show(<HomeCalendar isSignedIn={false} />);

  expect(
    await screen.findByRole("link", { name: "Прем’єра" }),
  ).toHaveAttribute("href", "/title/movie/7");
  expect(screen.getByText("СЕЗОН 3")).toBeInTheDocument();
  expect(screen.queryByText("Третій")).toBeNull();
  expect(screen.queryByText("Релізів немає")).toBeNull();
  expect(screen.getByText(/нижче прем’єри тижня/)).toBeInTheDocument();
  expect(mocks.premieres).toHaveBeenCalledWith(
    "/api/premieres?from=2027-01-12&to=2027-01-18&type=all",
  );
});

it("keeps the home week to the person's own titles when there are some", async () => {
  mocks.user = { id: "u1" };
  mocks.saved.mockResolvedValue([
    {
      id: "tmdb:1:movie",
      tmdbId: 1,
      mediaType: "movie",
      title: "Моє кіно",
      type: "movie",
      status: "upcoming",
      nextRelease: "2027-01-14",
      source: "tmdb",
      listTypes: ["watchlist"],
    },
  ]);
  show(<HomeCalendar isSignedIn />);

  expect(
    await screen.findByRole("link", { name: "Моє кіно, у твоєму списку" }),
  ).toBeInTheDocument();
  expect(mocks.premieres).not.toHaveBeenCalled();
});

it.each([
  [404, "Список прем’єр поки недоступний", false],
  [503, "Не вдалося завантажити прем’єри", true],
])("says one thing about an empty home week (%i)", async (status, text, retry) => {
  mocks.premieres.mockImplementation(async () =>
    Response.json({}, { status }),
  );
  show(<HomeCalendar isSignedIn={false} />);

  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(document.querySelector(".calendar-home__week")).toBeNull();
  expect(
    Boolean(screen.queryByRole("button", { name: "Спробувати ще" })),
  ).toBe(retry);
});

it("shows seven rolling days from today on a phone on Saturday and steps by seven days", async () => {
  vi.setSystemTime(new Date(2027, 0, 16, 12)); // Saturday
  phone = true;
  show();

  await screen.findByText(/Сьогодні тут тихо/);
  expect(mocks.premieres).toHaveBeenCalledWith(
    "/api/premieres?from=2027-01-16&to=2027-01-22&type=all",
  );
  const todayBtn = screen.getByRole("button", { name: "Сьогодні" });
  expect(todayBtn).toBeDisabled();

  fireEvent.click(screen.getByRole("button", { name: "Наступний період" }));
  await waitFor(() =>
    expect(mocks.premieres).toHaveBeenCalledWith(
      "/api/premieres?from=2027-01-23&to=2027-01-29&type=all",
    ),
  );
  expect(todayBtn).toBeEnabled();

  fireEvent.click(screen.getByRole("button", { name: "Попередній період" }));
  fireEvent.click(screen.getByRole("button", { name: "Попередній період" }));
  await waitFor(() =>
    expect(mocks.premieres).toHaveBeenCalledWith(
      "/api/premieres?from=2027-01-09&to=2027-01-15&type=all",
    ),
  );

  fireEvent.click(todayBtn);
  await waitFor(() => expect(todayBtn).toBeDisabled());
});

it("keeps «Сьогодні» enabled on a phone when a rolling week contains today after jumping", async () => {
  vi.setSystemTime(new Date(2027, 0, 16, 12)); // Saturday
  phone = true;
  mocks.user = { id: "u1" };
  mocks.query = "view=my";
  mocks.saved.mockResolvedValue([
    {
      id: "tmdb:27:movie",
      tmdbId: 27,
      mediaType: "movie",
      title: "Далекий реліз",
      type: "movie",
      status: "upcoming",
      nextRelease: "2027-01-27",
      source: "tmdb",
      listTypes: ["follow"],
    },
  ]);
  show();

  const jumpBtn = await screen.findByRole("button", { name: "Перейти" });
  fireEvent.click(jumpBtn);
  expect(screen.getByText(/27 січ\./)).toBeInTheDocument();

  const todayBtn = screen.getByRole("button", { name: "Сьогодні" });
  expect(todayBtn).toBeEnabled();

  fireEvent.click(screen.getByRole("button", { name: "Попередній період" }));
  fireEvent.click(screen.getByRole("button", { name: "Попередній період" }));
  expect(screen.getByText(/13 січ\./)).toBeInTheDocument();
  expect(todayBtn).toBeEnabled();

  fireEvent.click(todayBtn);
  expect(screen.getByText(/16 січ\./)).toBeInTheDocument();
  expect(todayBtn).toBeDisabled();
});
