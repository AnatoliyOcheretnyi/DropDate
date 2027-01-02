// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as devCacheReset from "./dev/cache/reset/route";
import * as login from "./auth/login/route";
import * as forgot from "./auth/password/forgot/route";
import * as reset from "./auth/password/reset/route";
import * as daily from "./recommendations/daily/route";
import * as challenges from "./games/challenges/route";
import * as leaderboard from "./games/leaderboard/route";
import * as similar from "./recommendations/similar/route";
import * as discover from "./discover/route";
import * as listItems from "./social/lists/items/route";
import * as listMembers from "./social/lists/members/route";
import * as publicList from "./social/public-list/route";

// The package only exists inside a Next build.
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

type Handler = (request: NextRequest) => Promise<Response>;

const request = (method: string, query = "") =>
  new NextRequest(`http://web.test/api/x${query}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(method === "GET" ? {} : { body: "{}" }),
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("proxy limits", () => {
  // These writes are sent once, so the proxy must outlast a wake of a minute.
  it.each<[string, Handler]>([
    ["auth/login", login.POST],
    ["auth/password/forgot", forgot.POST],
    ["auth/password/reset", reset.POST],
    ["dev/cache/reset", devCacheReset.POST],
    ["recommendations/daily", daily.POST],
  ])("%s waits for the backend for 90 seconds", async (_name, handler) => {
    const limit = vi.spyOn(AbortSignal, "timeout");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );

    await handler(request("POST"));

    expect(limit).toHaveBeenCalledWith(90_000);
  });

  // Next's own 500 would read as a server bug; 502 lets the client see a sleep.
  it.each<[string, Handler, string, string?]>([
    ["social/public-list", publicList.GET as Handler, "GET", "?token=t"],
    ["social/lists/items", listItems.POST as Handler, "POST"],
    ["social/lists/members", listMembers.POST as Handler, "POST"],
    ["games/challenges", challenges.GET as Handler, "GET"],
    ["games/leaderboard", leaderboard.GET as Handler, "GET", "?game=year"],
    [
      "recommendations/similar",
      similar.GET as Handler,
      "GET",
      "?tmdbId=1&mediaType=movie",
    ],
    ["discover", discover.GET as Handler, "GET", "?genres=drama"],
  ])(
    "%s answers 502 JSON when the backend cannot be reached",
    async (_name, handler, method, query) => {
      const send = vi.fn(async () => {
        throw new TypeError("fetch failed");
      });
      vi.stubGlobal("fetch", send);

      const response = await handler(request(method, query));

      expect(send).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(502);
      expect(await response.json()).toHaveProperty("message");
    },
  );
});

// The site's visitors may share one quota of the backend.
describe("public answers of the taste picker", () => {
  it.each<[string, Handler, string, string]>([
    [
      "discover",
      discover.GET as Handler,
      "?genres=drama&page=2&x=1",
      "/discover?genres=drama&page=2",
    ],
    [
      "discover",
      discover.GET as Handler,
      "?known=1&genres=drama&page=2",
      "/discover?genres=drama&page=2&known=1",
    ],
    [
      "discover",
      discover.GET as Handler,
      "?countries=ua&known=01",
      "/discover?countries=ua",
    ],
    [
      "recommendations/similar",
      similar.GET as Handler,
      "?tmdbId=1&mediaType=tv",
      "/recommendations/similar?tmdbId=1&mediaType=tv",
    ],
  ])(
    "%s is cached for an hour and sent without the account",
    async (_name, handler, query, sent) => {
      const send = vi.fn<typeof fetch>(async () => new Response("{}"));
      vi.stubGlobal("fetch", send);

      await handler(
        new NextRequest(`http://web.test/api/x${query}`, {
          headers: { authorization: "Bearer t" },
        }),
      );

      const [url, init] = send.mock.calls[0];
      expect(String(url)).toBe(`http://localhost:8080${sent}`);
      expect(init).toMatchObject({ next: { revalidate: 3600 } });
      expect(init?.headers).not.toHaveProperty("authorization");
    },
  );

  it("passes the backend's refusal on, and asks for a genre or a country", async () => {
    const send = vi.fn(async () => new Response("{}", { status: 429 }));
    vi.stubGlobal("fetch", send);

    expect(
      (await discover.GET(request("GET", "?genres=drama"))).status,
    ).toBe(429);
    expect((await discover.GET(request("GET", "?page=1"))).status).toBe(400);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
