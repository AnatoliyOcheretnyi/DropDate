import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import HomePage from "./page";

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
const second = { ...movie, id: 2, title: "Земля" };

it.each([{ movies: [movie] }, { movies: [movie, second] }, { movies: [movie, movie] }])(
  "renders the first movie while URL readers suspend (%#)",
  async ({ movies }) => {
    vi.stubGlobal("fetch", async () => Response.json({ popular: { movies } }));
    const doc = await renderHome();
    expect(doc.querySelectorAll("h1")).toHaveLength(1);
    expect(doc.querySelector("#home-hero-title")?.textContent).toContain(movie.title);
    for (const item of movies) {
      expect(doc.body.textContent).toContain(item.title);
    }
  },
);

it("keeps simultaneous server renders independent", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ popular: { movies: [movie] } }))
    .mockResolvedValueOnce(Response.json({ popular: { movies: [second] } })));
  const pages = await Promise.all([renderHome(), renderHome()]);
  expect(pages.map((doc) => doc.querySelector("#home-hero-title")?.textContent?.trim()))
    .toEqual([movie.title, second.title]);
});

it.each(["empty", "refused", "offline"])("keeps the home page when %s", async (state) => {
  vi.stubGlobal("fetch", async () => {
    if (state === "offline") throw new TypeError("offline");
    return Response.json({}, { status: state === "refused" ? 503 : 200 });
  });
  const doc = await renderHome();
  expect(doc.querySelector("main h1")?.textContent).toBe("DropDate — дати виходу фільмів і серіалів");
  expect(doc.querySelector("#home-hero-title")).toBeNull();
});
