import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeTemplate, track, type AnalyticsProperties } from "./analytics";

const fetchMock = vi.fn<typeof fetch>();
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1]!.body as string);

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("track", () => {
  it("publishes a vendor-neutral browser event", () => {
    const listener = vi.fn();
    window.addEventListener("dropdate:analytics", listener);

    track("daily_pick_revealed", { mediaType: "movie" });
    window.removeEventListener("dropdate:analytics", listener);

    expect(listener).toHaveBeenCalledOnce();
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({
      event: "daily_pick_revealed",
      mediaType: "movie",
    });
  });

  it("forwards events to a configured dataLayer", () => {
    window.dataLayer = [];
    track("page_view", { route: "/changelog" });
    expect(window.dataLayer).toContainEqual({
      event: "page_view",
      route: "/changelog",
    });
  });

  it("sends the event through the proxy without credentials", () => {
    track("page_view", { route: "/title/[mediaType]/[id]" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/events", {
      method: "POST",
      keepalive: true,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: expect.any(String),
    });
    expect(sentBody()).toEqual({
      event: "page_view",
      properties: { route: "/title/[mediaType]/[id]" },
    });
  });

  it("sends only allowed keys and values, and keeps the rest in the browser", () => {
    window.dataLayer = [];
    track("recommendation_opened", {
      surface: "world",
      mediaType: "tv",
      listType: "follow",
      count: 50,
      tmdbId: 7,
      country: "UA",
      items: "movie:7",
      personal: true,
    });

    expect(sentBody().properties).toEqual({
      surface: "world",
      mediaType: "tv",
      listType: "follow",
      count: 50,
    });
    expect(window.dataLayer[0]).toMatchObject({ tmdbId: 7, country: "UA" });
  });

  it.each<AnalyticsProperties>([
    { route: "/shared/abc" },
    { surface: "search" },
    { mediaType: "unknown" },
    { listType: "mine" },
    { count: 0 },
    { count: 51 },
    { count: 1.5 },
    { count: "3" },
  ])("drops %o but still sends the event", (properties) => {
    track("recommendations_shown", properties);
    expect(sentBody()).toEqual({ event: "recommendations_shown", properties: {} });
  });

  it("never throws or reports when sending fails", async () => {
    const consoleError = vi.spyOn(console, "error");
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(() => track("page_view")).not.toThrow();
    fetchMock.mockImplementationOnce(() => {
      throw new TypeError("blocked");
    });
    expect(() => track("page_view")).not.toThrow();
    await Promise.resolve();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe("routeTemplate", () => {
  it.each([
    ["/", "/"],
    ["/search?query=x", "/search"],
    ["/auth/verify?token=x", "/auth/verify"],
    ["/auth/reset#token=x", "/auth/reset"],
    ["/shared/abc", "/shared/[token]"],
    ["/shared/abc/", "/shared/[token]"],
    ["/friends/activity", "/friends/activity"],
    ["/friends/42", "/friends/[id]"],
    ["/friends/lists/42", "/friends/lists/[listId]"],
    ["/friends/lists", "/other"],
    ["/games", "/games"],
    ["/games/blitz", "/games/[game]"],
    ["/title/movie/550", "/title/[mediaType]/[id]"],
    ["/person/287", "/person/[id]"],
    ["/match", "/other"],
    ["/profile/dev", "/other"],
    ["/shared/abc/secret", "/other"],
  ])("turns %s into %s", (pathname, template) => {
    expect(routeTemplate(pathname)).toBe(template);
  });
});
