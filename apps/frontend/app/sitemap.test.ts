// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import sitemap, { revalidate } from "./sitemap";

const base = "https://example.org";
const pages = ["/", "/world", "/mood", "/games", "/bridge", "/changelog", "/privacy", "/terms", "/support", "/account/delete"];
const entries = (...paths: string[]) => [...pages, ...paths].map(path => ({ url: base + path }));
const movie = { id: 7, mediaType: "movie", releaseDate: "2026-01-01" };
const series = { id: 7, mediaType: "tv" };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("keeps the other lists when one times out", async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", base);
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  vi.stubGlobal("fetch", vi.fn()
    .mockImplementationOnce((_, { signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    }))
    .mockResolvedValueOnce(Response.json({ movies: [movie] }))
    .mockResolvedValueOnce(Response.json({ series: [] })));
  const result = sitemap();
  controller.abort();
  expect(await result).toEqual(entries("/title/movie/7"));
  expect(timeout).toHaveBeenCalledWith(3000);
});

it("uses canonical paths and keeps each valid media type and id once", async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", base + "/");
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ movies: [movie, movie], series: [series] }))
    .mockResolvedValueOnce(Response.json({ movies: [movie, null, { id: -1, mediaType: "movie" }, { id: 8, mediaType: "person" }] }))
    .mockResolvedValueOnce(Response.json({ series: [{ ...series, id: 9 }] })));
  expect(await sitemap()).toEqual(entries("/title/movie/7", "/title/tv/7", "/title/tv/9"));
  expect(vi.mocked(fetch).mock.calls.map(([url]) => new URL(String(url)).pathname))
    .toEqual(["/upcoming", "/popular", "/top-rated"]);
});

it("keeps public pages on failure and retries with concurrent independent lists", async () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", base);
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ movies: [movie] }, { status: 403 }))
    .mockResolvedValueOnce(new Response("", { status: 404 }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ movies: [] }))
    .mockResolvedValueOnce(new Response("invalid"))
    .mockResolvedValueOnce(Response.json({ movies: [movie] }));
  vi.stubGlobal("fetch", request);
  const first = sitemap();
  expect(request).toHaveBeenCalledTimes(3);
  expect(await first).toEqual(entries());
  expect(await sitemap()).toEqual(entries("/title/movie/7"));
  expect(revalidate).toBeGreaterThan(0);
  expect(revalidate).toBeLessThanOrEqual(300);
  for (const [, options] of request.mock.calls) {
    expect(options.cache).toBeUndefined();
    expect(options.next).toEqual({ revalidate });
    expect(options.signal).toBeInstanceOf(AbortSignal);
  }
});
