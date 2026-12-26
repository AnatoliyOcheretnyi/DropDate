// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

vi.mock("server-only", () => ({}));

afterEach(() => vi.unstubAllGlobals());

describe("POST /api/events", () => {
  it("forwards only the body to /events and returns the empty answer", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(
      new NextRequest("http://web.test/api/events?q=secret", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer secret",
          cookie: "dd_refresh=secret",
          "x-forwarded-for": "203.0.113.7",
        },
        body: '{"event":"page_view"}',
      }),
    );

    expect(response.status).toBe(204);
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe("/events");
    expect(new URL(String(url)).search).toBe("");
    expect(init?.body).toBe('{"event":"page_view"}');
    expect(init?.headers).toEqual({
      accept: "application/json",
      "content-type": "application/json",
    });
  });
});
