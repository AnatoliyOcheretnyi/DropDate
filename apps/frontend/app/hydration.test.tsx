import { act, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeCalendar } from "../src/features/home/components/HomeCalendar";
import { Footer } from "../src/widgets/Footer";
import CalendarPage from "./calendar/page";
import GamesPage from "./games/page";
import OfflinePage from "./offline/page";
import HomePage from "./page";
import { Providers } from "./providers";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// The HTML is built in one year and time zone and read in another.
const BUILT = { at: "2026-12-31T20:00:00Z", zone: "America/Los_Angeles" };
const READ = { at: "2028-06-15T12:00:00Z", zone: "Pacific/Kiritimati" };

const zone = process.env.TZ;
const clock = ({ at, zone }: typeof BUILT) => {
  process.env.TZ = zone;
  vi.setSystemTime(new Date(at));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date"] });
  // A week with a premiere keeps its days whether or not the answer is in yet.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    Response.json(
      String(input).includes("/premieres")
        ? {
            items: ["2028-06-15", "2028-06-16"].map((releaseDate, id) => ({
              id: id + 1,
              mediaType: "movie",
              title: "Фільм",
              releaseDate,
            })),
          }
        : {},
    ),
  );
});

afterEach(() => {
  process.env.TZ = zone;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const openLater = async (page: ReactNode) => {
  const tree = <Providers>{page}</Providers>;
  clock(BUILT);
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(tree);
  const built = container.textContent ?? "";

  clock(READ);
  const errors: unknown[] = [];
  const root = await act(async () =>
    hydrateRoot(container, tree, {
      onRecoverableError: (error) => errors.push(error),
    }),
  );
  const shown = container.textContent ?? "";
  act(() => root.unmount());
  return { built, shown, errors };
};

describe("HTML built on another day", () => {
  it("hydrates the footer and shows the current year", async () => {
    const { built, shown, errors } = await openLater(<Footer />);
    expect(errors).toEqual([]);
    expect(built).not.toMatch(/© \d/);
    expect(shown).toContain("© 2028 DropDate");
  });

  // The only dated block in the home page's HTML.
  it("hydrates the home calendar and shows today", async () => {
    const { built, shown, errors } = await openLater(
      <HomeCalendar isSignedIn={false} />,
    );
    expect(errors).toEqual([]);
    expect(built).not.toMatch(/грудня|січня/);
    // The module's formatters keep the zone the tests started in, so the day
    // may be one off here; a browser has a single zone.
    expect(shown).toMatch(/СЬОГОДНІ1[56] червня/);
  });

  // Neither home page is built before the session is known, so no date of the
  // build can reach a reader.
  it("hydrates the home page", async () => {
    const { built, errors } = await openLater(await HomePage());
    expect(errors).toEqual([]);
    expect(built).toContain("Завантажуємо головну…");
    expect(built).not.toContain("Фільм");
  });

  it("hydrates the games hub and names today's game", async () => {
    const { built, shown, errors } = await openLater(<GamesPage />);
    expect(errors).toEqual([]);
    expect(built).toContain("Гра дня");
    expect(shown).toMatch(/ · 16 червня/);
  });

  it("still marks a game played today, saved by the version before", async () => {
    const played = { plays: 1, bestScore: 40, bestStreak: 0, lastPlayedAt: READ.at };
    const keys = ["battle_release_date", "blitz", "battle_rating", "year"];
    localStorage.setItem(
      "dropdate.games.stats.v1",
      JSON.stringify(Object.fromEntries(keys.map((key) => [key, played]))),
    );
    const { shown, errors } = await openLater(<GamesPage />);
    localStorage.clear();
    expect(errors).toEqual([]);
    expect(shown).toContain("Сьогодні вже зіграно");
  });

  it("hydrates the offline page and then shows the list kept here", async () => {
    localStorage.setItem(
      "dropdate:offline-list:v1",
      JSON.stringify({
        v: 1,
        userId: "u1",
        items: [{ title: "Дюна", date: "2028-07-01T12:00:00Z" }],
      }),
    );
    const { built, shown, errors } = await openLater(<OfflinePage />);
    localStorage.clear();
    expect(errors).toEqual([]);
    expect(built).not.toContain("Дюна");
    expect(shown).toContain("Дюна");
    expect(shown).toMatch(/[12] лип/);
  });

  it("hydrates the calendar and names the current month", async () => {
    const { built, shown, errors } = await openLater(<CalendarPage />);
    expect(errors).toEqual([]);
    expect(built).not.toContain("2026");
    expect(shown).toContain("Червень 2028");
  });
});
