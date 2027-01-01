import { URL } from "node:url";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HomeRails, selectRail, useHomeRail } from "./HomeRails";
import { fetchHomeSections } from "../api/homeApi";
import { fetchDiscoverResults } from "../api/discoverApi";
import { requestApi } from "../../../shared/api/http";
import { NewReleases } from "./NewReleases";

vi.mock("../../../shared/api/http", () => ({
  requestApi: vi.fn(),
}));

it("treats an empty home response as four empty sections", async () => {
  vi.mocked(requestApi).mockResolvedValue({ ok: true, payload: {}, status: 200 });
  expect(await fetchHomeSections()).toEqual({
    upcoming: [], popularMovies: [], popularSeries: [], topRated: [],
  });
});

it("preserves request failure for unavailable discovery", async () => {
  vi.mocked(requestApi).mockResolvedValue({ ok: false, payload: null, status: 404 });
  await expect(fetchDiscoverResults([], [], 1)).rejects.toThrow();
});

it("stops pagination when discovery omits results", async () => {
  vi.mocked(requestApi).mockResolvedValue({ ok: true, payload: { hasMore: true }, status: 200 });
  expect(await fetchDiscoverResults([], [], 1)).toMatchObject({ results: [], hasMore: false });
});

vi.mock("../../../shared/api/backendFetch", () => ({
  backendFetch: async () => new Response("{}"),
}));

it("accepts missing release lists on every tab", async () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <NewReleases movies={[]} series={[]} isLoading={false} getListTypes={() => []} onChangeLists={vi.fn()} />
    </QueryClientProvider>,
  );
  await screen.findByText("Тут поки порожньо — спробуй інший фільтр.");
  for (const tab of screen.getAllByRole("tab")) fireEvent.click(tab);
  expect(screen.getAllByRole("tab")).toHaveLength(4);
  expect(screen.getByText("Тут поки порожньо — спробуй інший фільтр.")).toBeInTheDocument();
});

const movies = [1, 2, 3, 4, 5, 6].map((id) => ({ id, mediaType: "movie" }));

it("keeps empty, single and short rows and restores a row with three survivors", () => {
  for (const size of [0, 1, 3, 4]) {
    const row = movies.slice(0, size);
    expect(selectRail(row, ["movie:1"], 6)).toEqual(row);
  }
});

it("keeps four survivors and distinguishes TV from movies", () => {
  const row = [{ id: 1, mediaType: "tv" }, ...movies.slice(0, 4)];
  expect(selectRail(row, ["movie:1"], 6)).toEqual([row[0], ...movies.slice(1, 4)]);
  expect(selectRail([...movies, movies[0]], [], 10)).toEqual(movies);
});

function Rows({ loaded }: { loaded: boolean }) {
  const lower = useHomeRail("new", movies, 4);
  useHomeRail("released", loaded ? movies.slice(0, 1) : []);
  useHomeRail("upcoming", loaded ? movies.slice(1, 2) : []);
  return <output>{lower.map((item) => item.id).join(",")}</output>;
}

it("gives two earlier rows priority when both arrive late and releases their slots", () => {
  const page = (loaded: boolean) => <HomeRails><Rows loaded={loaded} /></HomeRails>;
  const { rerender } = render(page(false));
  expect(screen.getByText("1,2,3,4")).toBeInTheDocument();
  rerender(page(true));
  expect(screen.getByText("3,4,5,6")).toBeInTheDocument();
  rerender(page(false));
  expect(screen.getByText("1,2,3,4")).toBeInTheDocument();
});

function ChartFallback() {
  const popular = Array.from({ length: 18 }, (_, index) => ({
    id: index + 1,
    mediaType: "movie",
  }));
  useHomeRail("continue", popular.slice(0, 1));
  const chart = useHomeRail("chart", popular, 10);
  const discovery = useHomeRail("discovery", popular, 4);
  return <output>{chart.map((item) => item.id).join(",")}|{discovery.map((item) => item.id).join(",")}</output>;
}

it("keeps chart ranks and reserves all ten titles before discovery", () => {
  render(<HomeRails><ChartFallback /></HomeRails>);
  expect(screen.getByText("1,2,3,4,5,6,7,8,9,10|11,12,13,14")).toBeInTheDocument();
});

describe("home layout", () => {
  const source = readFileSync(join(__dirname, "../screens/HomeScreen.tsx"), "utf8");
  it("puts personal rows before the chart and discovery", () => {
    expect(source).toMatch(/<ContinueWatching[^]*<HomeCalendar[^]*kind="released"[^]*<TopTen[^]*<DiscoverySection/);
  });
  it("passes the complete popularity list to the chart", () => {
    expect(source).toMatch(/<TopTen\s+items=\{sectionState\.popularMovies\}/);
  });
  it("uses inline onboarding", () => {
    expect(source).toMatch(/<HomeTasteSurvey place="top"[^]*<HomeHero[^]*<HomeTasteSurvey place="feed"[^]*<TopTen/);
    expect(source).not.toContain('emphasis="overlay"');
  });
  it("removes the footer spacer at every breakpoint", () => {
    const css = readFileSync(join(__dirname, "../../../shared/styles/base.css"), "utf8");
    expect(css.match(/main\.page--home\s*\{[^}]*padding-bottom: 0;/g)).toHaveLength(2);
  });
});
