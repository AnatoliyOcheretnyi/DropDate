// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

describe("continue watching proxy", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["", "?finished=1"])("forwards the query %j and the authorization", async (query) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"items":[]}'));
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(
      new NextRequest(`http://localhost/api/episodes/continue${query}`, {
        headers: { authorization: "Bearer test" },
      }),
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(new RegExp(`/episodes/continue${query.replace("?", "\\?")}$`));
    expect(init.headers.authorization).toBe("Bearer test");
    expect(await response.json()).toEqual({ items: [] });
  });
});
