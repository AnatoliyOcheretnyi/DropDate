// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTitle } from "./loadTitle";

// Next provides both at build time; plain React and node_modules do not.
vi.mock("server-only", () => ({}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: <T,>(fn: T) => fn,
}));

const details = { id: 7, mediaType: "movie", title: "Фільм" };
const answer = (body: string, status = 200) =>
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status })));

describe("loadTitle", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns the details and states the cache and time limit", async () => {
    answer(JSON.stringify({ details, recommendations: [] }));
    expect(await loadTitle("movie", 7)).toEqual({ kind: "ok", details });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(String(url)).toMatch(/\/details\?tmdbId=7&mediaType=movie$/);
    expect(init?.next).toEqual({ revalidate: 21600 });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("is notFound only for a 404", async () => {
    answer("{}", 404);
    expect(await loadTitle("movie", 7)).toEqual({ kind: "notFound" });
  });

  it.each([
    ["400", "{}", 400],
    ["429", "{}", 429],
    ["500", "{}", 500],
    ["bad JSON", "<html>", 200],
    ["null", "null", 200],
    ["no details", "{}", 200],
    ["empty title", JSON.stringify({ details: { ...details, title: " " } }), 200],
  ])("is unavailable for %s", async (_, body, status) => {
    answer(body, status);
    expect(await loadTitle("movie", 7)).toEqual({ kind: "unavailable" });
  });

  it.each(["TimeoutError", "TypeError"])("is unavailable when fetch throws %s", async (name) => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Object.assign(new Error(), { name })));
    expect(await loadTitle("movie", 7)).toEqual({ kind: "unavailable" });
  });
});
