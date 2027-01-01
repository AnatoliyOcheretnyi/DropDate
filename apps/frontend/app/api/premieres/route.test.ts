// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "./route";

vi.mock("server-only", () => ({}));

afterEach(() => vi.unstubAllGlobals());

const ask = () =>
  GET(
    new NextRequest(
      "http://web.test/api/premieres?from=2027-01-01&to=2027-01-07&type=tv",
      { headers: { authorization: "Bearer secret" } },
    ),
  );

it("passes the period on, without the reader's session and without a cache", async () => {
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
