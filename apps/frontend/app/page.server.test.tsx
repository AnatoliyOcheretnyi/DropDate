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

// What the page hands to the browser: the films themselves are not in the HTML
// until the session is known.
const renderHome = async (titles: string[]) => {
  const movies = titles.map((title, i) => ({ id: i + 1, mediaType: "movie", title }));
  vi.stubGlobal("fetch", async () => Response.json({ popular: { movies } }));
  const page = await HomePage();
  return { data: JSON.stringify(page), html: renderToString(<Providers>{page}</Providers>) };
};

// One server process rebuilds the page every hour.
it("passes on the current films, not those of an earlier render", async () => {
  expect((await renderHome([])).data).not.toContain("Земля");
  expect((await renderHome(["Земля"])).data).toContain("Земля");
  const latest = await renderHome(["Довбуш"]);
  expect(latest.data).toContain("Довбуш");
  expect(latest.data).not.toContain("Земля");
  expect(latest.html).not.toContain("Довбуш");
});
