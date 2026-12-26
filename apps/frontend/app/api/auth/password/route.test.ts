// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as forgot } from "./forgot/route";
import { POST as reset } from "./reset/route";

vi.mock("server-only", () => ({}));

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ["forgot", forgot, 202, { status: "sent" }, '{"email":"a@b.co"}'],
  ["reset", reset, 200, { status: "reset" }, '{"token":"t","password":" P "}'],
])("POST /api/auth/password/%s", (name, handler, status, payload, body) => {
  it("passes the body on and neither credentials nor the query", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify(payload), { status }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await handler(
      new NextRequest(`http://web.test/api/auth/password/${name}?x=1`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer t",
          cookie: "refresh=1",
        },
        body,
      }),
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).pathname).toBe(`/auth/password/${name}`);
    expect(new URL(String(url)).search).toBe("");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(body);
    expect(init?.headers).toEqual({
      accept: "application/json",
      "content-type": "application/json",
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(payload);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
