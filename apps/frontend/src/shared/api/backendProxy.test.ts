// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxyBackend } from "./backendProxy";

vi.mock("server-only", () => ({}));

const request = () =>
  new NextRequest("http://web.test/api/events?q=secret", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer t",
      cookie: "refresh=1",
    },
    body: '{"event":"page_view"}',
  });

const backend = (response: Response) => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

afterEach(() => vi.unstubAllGlobals());

describe("proxyBackend", () => {
  it.each([204, 205, 304])("passes %i on with an empty body", async (status) => {
    backend(new Response(null, { status }));

    const response = await proxyBackend(request(), "/events");

    expect(response.status).toBe(status);
    expect(await response.text()).toBe("");
  });

  it("keeps set-cookie on an empty response only when asked", async () => {
    const reply = () =>
      new Response(null, { status: 204, headers: { "set-cookie": "a=1" } });

    backend(reply());
    const kept = await proxyBackend(request(), "/events", { forwardSetCookie: true });
    backend(reply());
    const dropped = await proxyBackend(request(), "/events");

    expect(kept.headers.get("set-cookie")).toBe("a=1");
    expect(dropped.headers.get("set-cookie")).toBeNull();
  });

  it("forwards neither credentials nor the query when told not to", async () => {
    const fetchMock = backend(new Response(null, { status: 204 }));

    await proxyBackend(request(), "/events", { forwardAuth: false, forwardQuery: false });

    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).search).toBe("");
    expect(init?.headers).toEqual({
      accept: "application/json",
      "content-type": "application/json",
    });
  });

  it("still passes a JSON error through", async () => {
    backend(new Response('{"code":"unknown_event"}', { status: 400 }));

    const response = await proxyBackend(request(), "/events");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "unknown_event" });
  });
});
