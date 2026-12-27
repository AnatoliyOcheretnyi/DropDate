import { expect, test, type APIRequestContext } from "@playwright/test";

// Plain requests, no JavaScript. The e2e server has no reachable backend, so a
// valid title here is the "backend unavailable" case.
const read = async (request: APIRequestContext, path: string) => {
  const response = await request.get(path);
  const html = await response.text();
  return {
    status: response.status(),
    canonical: /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1],
    ogUrl: /<meta property="og:url" content="([^"]*)"/.exec(html)?.[1],
  };
};

const pathOf = (url?: string) => (url ? new URL(url).pathname + new URL(url).search : url);

// A root loading.tsx would turn these into 200.
test("a bad title address answers 404", async ({ request }) => {
  for (const path of ["/title/game/1", "/title/movie/abc", "/title/movie/0", "/title/tv/2147483648"]) {
    expect((await read(request, path)).status, path).toBe(404);
  }
});

test("a title stays a page of its own while the backend is unavailable", async ({ request }) => {
  const page = await read(request, "/title/movie/7?utm=1");
  expect(page.status).toBe(200);
  expect(pathOf(page.canonical)).toBe("/title/movie/7");
});

test("other pages do not point at the home page", async ({ request }) => {
  for (const [path, own] of [["/", "/"], ["/calendar?x=1", "/calendar"], ["/changelog", "/changelog"]]) {
    const page = await read(request, path);
    expect(pathOf(page.canonical), path).toBe(own);
    // Its own address or none, never the one of the home page.
    expect([undefined, own], path).toContain(pathOf(page.ogUrl));
  }
});
