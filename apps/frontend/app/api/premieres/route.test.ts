// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPublicCache } from "../../../src/shared/api/publicCache";
import { GET } from "./route";

vi.mock("server-only", () => ({}));

beforeEach(() => clearPublicCache());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ask = () =>
  GET(
    new NextRequest(
      "http://web.test/api/premieres?from=2027-01-01&to=2027-01-07&type=tv",
      { headers: { authorization: "Bearer secret" } },
    ),
  );

it("passes the period on, without the reader's session and without a fetch cache", async () => {
  const backend = vi.fn(async (_url: URL, _init: RequestInit) =>
    Response.json({ items: [], partial: true }),
  );
  vi.stubGlobal("fetch", backend);

  const response = await ask();

  const [url, init] = backend.mock.calls[0];
  expect(url.pathname + url.search).toBe(
    "/premieres?from=2027-01-01&to=2027-01-07&type=tv",
  );
  expect(init.cache).toBe("no-store");
  expect(init.headers).not.toHaveProperty("authorization");
  expect(await response.json()).toEqual({ items: [], partial: true });
});

it("keeps the 404 of a server that has no premieres", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("404 page not found", { status: 404 })),
  );
  expect((await ask()).status).toBe(404);
});

const backendSays = (body: unknown, status = 200) => {
  const backend = vi.fn(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", backend);
  return backend;
};

it("asks the backend once in ten minutes for the same period", async () => {
  vi.useFakeTimers({ now: new Date("2027-01-02T23:55:00Z") });
  const backend = backendSays({ items: [{ id: 1 }] });

  await ask();
  vi.advanceTimersByTime(10 * 60_000 - 1);
  const kept = await ask();
  expect(kept.status).toBe(200);
  expect(await kept.json()).toEqual({ items: [{ id: 1 }] });
  expect(backend).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(1);
  await ask();
  expect(backend).toHaveBeenCalledTimes(2);
});

it("keeps different periods apart", async () => {
  const backend = backendSays({ items: [{ id: 1 }] });
  await ask();
  await GET(new NextRequest("http://web.test/api/premieres?from=2027-01-08&to=2027-01-14"));
  expect(backend).toHaveBeenCalledTimes(2);
});

it.each<[string, unknown, number]>([
  ["a partial answer", { items: [{ id: 1 }], partial: true }, 200],
  ["an empty answer", { items: [] }, 200],
  ["an answer without items", {}, 200],
  ["an error", { message: "x" }, 503],
  ["a refusal by the limit", { message: "x" }, 429],
])("does not keep %s", async (_name, body, status) => {
  const backend = backendSays(body, status);
  expect((await ask()).status).toBe(status);
  expect((await ask()).status).toBe(status);
  expect(backend).toHaveBeenCalledTimes(2);
});
