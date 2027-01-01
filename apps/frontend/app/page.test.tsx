import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import HomePage from "./page";
import { siteDescription, siteTitle } from "./site";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => {
    // Static prerendering suspends components that read the request URL.
    throw new Promise(() => {});
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderHome() {
  const html = renderToString(
    <QueryClientProvider client={new QueryClient()}>
      {await HomePage()}
    </QueryClientProvider>,
  );
  return new DOMParser().parseFromString(html, "text/html");
}

const movie = { id: 1, mediaType: "movie", title: "Тіні забутих предків" };

// The session is unknown on the server, so neither home page is in the HTML:
// only what is true for both.
it.each(["filled", "empty", "refused", "offline"])(
  "serves the site's heading and description when the home data is %s",
  async (state) => {
    vi.stubGlobal("fetch", async () => {
      if (state === "offline") throw new TypeError("offline");
      return Response.json(
        state === "filled" ? { popular: { movies: [movie] } } : {},
        { status: state === "refused" ? 503 : 200 },
      );
    });
    const doc = await renderHome();
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelector("main h1")?.textContent).toBe(siteTitle);
    expect(doc.body.textContent).toContain(siteDescription);
    expect(doc.body.textContent).toContain("Завантажуємо головну…");
    expect(doc.body.textContent).not.toContain(movie.title);
    expect(doc.querySelector("#home-hero-title, #guest-heading")).toBeNull();
  },
);
