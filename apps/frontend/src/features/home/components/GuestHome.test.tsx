import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuestHome } from "./GuestHome";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push }),
}));
vi.mock("./TastePicker", () => ({
  TastePicker: () => <h2>Обери три улюблені</h2>,
}));
vi.mock("./TopTen", () => ({ TopTen: () => <h2>Топ-10</h2> }));
const setSuggestionLists = vi.fn();
let savedItem: { nextRelease: string } | undefined;
vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({
    getListTypes: () => [],
    getSavedItem: () => savedItem,
    setSuggestionLists,
    isSavedLoaded: true,
  }),
}));
vi.mock("../../../widgets/AuthModal", () => ({
  AuthModal: ({ initialMode }: { initialMode: string }) => (
    <div role="dialog">{initialMode}</div>
  ),
}));

const card = {
  tmdbId: 5,
  mediaType: "movie" as const,
  title: "Таємна відповідь",
  year: "1999",
  genres: ["Драма"],
  releaseDate: "1999-01-01",
  backdropUrl: "https://image.tmdb.org/t/p/w1280/frame.jpg",
};

const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const films = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    mediaType: "movie",
    title: `Прем'єра ${i + 1}`,
    releaseDate: day(i),
  }));

let premieres: () => Response;

beforeEach(() => {
  premieres = () => Response.json({ items: films(7) });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    String(input).includes("/premieres") ? premieres() : Response.json({}),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockClear();
  setSuggestionLists.mockClear();
  savedItem = undefined;
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GuestHome popularMovies={[]} />
    </QueryClientProvider>,
  );

describe("GuestHome", () => {
  it("has its blocks in order and five premiere rows", async () => {
    open();
    const rows = await screen.findByRole("list", { name: "Найближчі прем’єри" });
    expect(rows.children).toHaveLength(5);
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      "Обери три улюблені",
      "Що подивитись сьогодні",
      "Кадр дня",
      "Що дає акаунт",
      "Топ-10",
    ]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Знай, коли вийде. Знайди, що подивитись.",
    );
    expect(
      screen.getByRole("link", { name: "Весь календар" }).getAttribute("href"),
    ).toBe("/calendar");
    expect(
      screen.getByRole("link", { name: /^Прем'єра 1/ }).getAttribute("href"),
    ).toBe("/title/movie/1");
    fireEvent.click(screen.getByRole("button", { name: "Нагадати: Прем'єра 1" }));
    // One press reminds; the lists are one more press away.
    expect(setSuggestionLists).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      ["follow"],
      expect.anything(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Інший список" }));
    expect(
      screen.getByRole("dialog", { name: /Прем'єра 1/ }),
    ).toBeTruthy();
  });

  it("prefers a premiere of another day to a second one of the same day", async () => {
    const at = (id: number, offset: number) => ({ ...films(id)[id - 1], releaseDate: day(offset) });
    premieres = () =>
      Response.json({ items: [at(1, 1), at(2, 1), at(3, 1), at(4, 2), at(5, 3), at(6, 4)] });
    open();
    await screen.findByRole("button", { name: "Нагадати: Прем'єра 1" });
    expect(
      screen.getAllByRole("button", { name: /^Нагадати: / }).map((b) => b.getAttribute("aria-label")),
    ).toEqual([1, 2, 4, 5, 6].map((n) => `Нагадати: Прем'єра ${n}`));
  });

  it("gives a saved title with a past date the date of today's premiere", async () => {
    savedItem = { nextRelease: day(-300) };
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Нагадати: Прем'єра 1" }));
    expect(setSuggestionLists).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      expect.anything(),
      expect.objectContaining({ nextRelease: day(0), status: "upcoming" }),
    );
  });

  it.each([
    ["empty", () => Response.json({ items: [] }), "Найближчими тижнями прем’єр не знайдено."],
    ["missing", () => Response.json({}, { status: 404 }), "Список прем’єр поки недоступний."],
    ["partial", () => Response.json({ items: [], partial: true }), "Не вдалося отримати всі прем’єри."],
  ])("says so when premieres are %s", async (_, answer, text) => {
    premieres = answer;
    open();
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Весь календар" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Що дає акаунт" })).toBeTruthy();
  });

  it("offers a retry after a failure, and focuses what it brought", async () => {
    premieres = () => Response.json({}, { status: 500 });
    open();
    const retry = await screen.findByRole("button", { name: "Спробувати ще" });
    premieres = () => Response.json({ items: films(1) });
    fireEvent.click(retry);
    const rows = await screen.findByRole("list", { name: "Найближчі прем’єри" });
    await waitFor(() => expect(document.activeElement).toBe(rows.parentElement));
  });

  it("passes the mood and the phrase on", () => {
    open();
    expect(
      screen.getByRole("link", { name: "Полоскотати нерви" }).getAttribute("href"),
    ).toBe("/mood?mood=scary");
    const input = screen.getByLabelText("Або опиши своїми словами");
    const submit = screen.getByRole("button", { name: "Підібрати" });
    fireEvent.change(input, { target: { value: " ab " } });
    fireEvent.click(submit);
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Напиши щонайменше 3 символи.");
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "  кіно & дощ " } });
    fireEvent.click(submit);
    expect(push).toHaveBeenCalledWith(`/vibe?q=${encodeURIComponent("кіно & дощ")}`);
  });

  it("shows today's frame without naming the film", async () => {
    vi.stubGlobal("fetch", async () => Response.json({}));
    const http = await import("../../games/api/games");
    const frame = vi
      .spyOn(http, "fetchFrameOfTheDay")
      .mockResolvedValue({ day: day(0), card });
    const { container } = open();
    expect(await screen.findByAltText("Розмитий кадр дня")).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/Таємна відповідь|1999|Драма/);
    expect(
      screen.getByRole("link", { name: "Грати в «Кадр дня»" }).getAttribute("href"),
    ).toBe("/games/frame");
    frame.mockRestore();
  });

  it("opens registration", () => {
    open();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Створити акаунт" }));
    expect(screen.getByRole("dialog").textContent).toBe("register");
  });
});
