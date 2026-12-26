// @vitest-environment node
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import HomePage from "./page";
import { Providers } from "./providers";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const renderHome = async (titles: string[]) => {
  const movies = titles.map((title, i) => ({ id: i + 1, mediaType: "movie", title }));
  vi.stubGlobal("fetch", async () => Response.json({ popular: { movies } }));
  return renderToString(<Providers>{await HomePage()}</Providers>);
};

// One server process rebuilds the page every hour.
it("renders the current films, not those of an earlier render", async () => {
  expect(await renderHome([])).not.toContain("Земля");
  expect(await renderHome(["Земля"])).toContain("Земля");
  const latest = await renderHome(["Довбуш"]);
  expect(latest).toContain("Довбуш");
  expect(latest).not.toContain("Земля");
});
