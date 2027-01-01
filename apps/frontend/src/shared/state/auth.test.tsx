import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, fetchWithAuth, useAuth } from "./auth";
import { hasSignedInBefore } from "../lib/signedInBefore";
import { markNotSent, useWakeStore } from "./backendWake";
import { webApi } from "../api/http";

vi.mock("next/navigation", () => ({ usePathname: () => "/world" }));
vi.mock("../api/http", () => ({ webApi: { post: vi.fn(), request: vi.fn() } }));
const user = {
  id: "u1",
  email: "viewer@example.com",
  username: "viewer",
  isSuperuser: false,
};
const payload = (accessToken: string) => ({
  status: 200,
  data: { user, accessToken },
});
const fetchMock = vi.fn<typeof fetch>();

async function signIn() {
  const { result } = renderHook(() => useAuth());
  vi.mocked(webApi.post).mockResolvedValueOnce(payload("expired-token"));
  await act(() => result.current.login("viewer@example.com", "test-password"));
  return result;
}

describe("authenticated discovery requests after session expiry", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    vi.mocked(webApi.post).mockReset();
  });
  afterEach(async () => {
    const { result } = renderHook(() => useAuth());
    vi.mocked(webApi.post).mockResolvedValue({ status: 204, data: {} });
    await act(() => result.current.logout());
    vi.unstubAllGlobals();
  });

  it("refreshes once for simultaneous expired world/passport requests and returns films", async () => {
    const auth = await signIn();
    let resolveRefresh!: (value: ReturnType<typeof payload>) => void;
    vi.mocked(webApi.post).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    fetchMock.mockImplementation(async (_url, init) => {
      const token = new Headers(init?.headers).get("authorization");
      return token === "Bearer fresh-token"
        ? new Response(JSON.stringify({ items: [{ title: "Томіріс" }] }), {
            status: 200,
          })
        : new Response(
            JSON.stringify({ error: "Увійди для персональної добірки" }),
            { status: 401 },
          );
    });
    const requests = [
      fetchWithAuth("/api/world?country=KZ&mode=personal"),
      fetchWithAuth("/api/world/passport"),
    ];
    await act(async () => {
      await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf("function"));
      resolveRefresh(payload("fresh-token"));
      const responses = await Promise.all(requests);
      expect(responses.every((r) => r.status === 200)).toBe(true);
      expect((await responses[0].json()).items[0].title).toBe("Томіріс");
    });
    expect(
      vi
        .mocked(webApi.post)
        .mock.calls.filter(([url]) => url === "/api/auth/refresh"),
    ).toHaveLength(1);
    expect(auth.current.accessToken).toBe("fresh-token");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("clears an expired login if refresh is rejected, without retrying endlessly", async () => {
    const auth = await signIn();
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    vi.mocked(webApi.post).mockResolvedValue({ status: 401, data: {} });
    await act(async () =>
      expect((await fetchWithAuth("/api/world?mode=personal")).status).toBe(
        401,
      ),
    );
    expect(auth.current.user).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not refresh for upstream errors or retry a second 401", async () => {
    await signIn();
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 502 }));
    expect((await fetchWithAuth("/api/world?country=KZ")).status).toBe(502);
    expect(webApi.post).toHaveBeenCalledTimes(1); // login only
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 401 }),
    );
    vi.mocked(webApi.post).mockResolvedValue(payload("fresh-token"));
    await act(async () =>
      expect((await fetchWithAuth("/api/world?mode=personal")).status).toBe(
        401,
      ),
    );
    expect(
      fetchMock.mock.calls.filter(([url]) => url !== "/api/health"),
    ).toHaveLength(3);
  });
  it("does not restore a signed-out account when a delayed refresh finishes", async () => {
    const auth = await signIn();
    let resolveRefresh!: (value: ReturnType<typeof payload>) => void;
    vi.mocked(webApi.post).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    let refresh!: Promise<void>;
    act(() => {
      refresh = auth.current.refresh();
    });
    vi.mocked(webApi.post).mockResolvedValueOnce({ status: 204, data: {} });
    await act(async () => {
      const leaving = auth.current.logout();
      resolveRefresh(payload("late-token"));
      await Promise.all([refresh, leaving]);
    });
    expect(auth.current.user).toBeNull();
    expect(auth.current.accessToken).toBeNull();
  });
});

describe("session requests and a sleeping or missing backend", () => {
  const posts = (url: string) =>
    vi.mocked(webApi.post).mock.calls.filter(([called]) => called === url)
      .length;
  const session = () => renderHook(() => useAuth()).result;
  const boot = async () => {
    const view = render(<AuthProvider>{null}</AuthProvider>);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    return view;
  };
  const offline = () => {
    throw markNotSent(new Error("Network Error"));
  };

  beforeEach(async () => {
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(webApi.post).mockReset();
    vi.mocked(webApi.post).mockResolvedValue({ status: 204, data: {} });
    const previous = session();
    await act(() => previous.current.logout());
    vi.mocked(webApi.post).mockClear();
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends login, refresh and logout once after an ambiguous outcome", async () => {
    vi.mocked(webApi.post).mockResolvedValue({ status: 504, data: {} });
    const auth = session();
    await act(async () => {
      await expect(auth.current.login("a@b.c", "password")).rejects.toThrow();
      await expect(auth.current.refresh()).rejects.toMatchObject({
        retrySafe: null,
      });
      await auth.current.logout();
    });
    expect(posts("/api/auth/login")).toBe(1);
    expect(posts("/api/auth/refresh")).toBe(1);
    expect(posts("/api/auth/logout")).toBe(1);
  });

  it("keeps the logout notice through a wake longer than the notice", async () => {
    await boot();
    const auth = session();
    vi.mocked(webApi.post).mockResolvedValueOnce(payload("token"));
    await act(() => auth.current.login("a@b.c", "password"));
    vi.mocked(webApi.post).mockResolvedValueOnce({ status: 502, data: {} });
    await act(async () => void (await auth.current.logout()));

    act(() => useWakeStore.setState({ status: "waking" }));
    act(() => void vi.advanceTimersByTime(60_000));
    act(() => useWakeStore.setState({ status: "ready" }));
    act(() => void vi.advanceTimersByTime(900));
    act(() => useWakeStore.setState({ status: "idle" }));
    act(() => void vi.advanceTimersByTime(7_999));
    expect(screen.queryByRole("alert")).not.toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["a 502", async () => ({ status: 502, data: {} })],
    ["a local 503 of a request never sent", async () => ({ status: 503, data: {} })],
    ["no answer", async () => offline()],
  ])("stays signed in and says so when logout gets %s", async (_name, reply) => {
    await boot();
    const auth = session();
    vi.mocked(webApi.post).mockResolvedValueOnce(payload("token"));
    await act(() => auth.current.login("a@b.c", "password"));
    const cleared = vi.fn();
    window.addEventListener("saved:clear", cleared);
    vi.mocked(webApi.post).mockClear();
    vi.mocked(webApi.post).mockImplementationOnce(reply);

    await act(async () => expect(await auth.current.logout()).toBe(false));
    expect(auth.current.accessToken).toBe("token");
    expect(auth.current.user).not.toBeNull();
    expect(cleared).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "Не вдалося вийти. Спробуй ще раз.",
    );
    expect(posts("/api/auth/logout")).toBe(1);

    await act(async () => expect(await auth.current.logout()).toBe(true));
    expect(auth.current.user).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    window.removeEventListener("saved:clear", cleared);
  });

  it.each([401, 403])("signs out when logout answers %s", async (status) => {
    const auth = session();
    vi.mocked(webApi.post).mockResolvedValueOnce(payload("token"));
    await act(() => auth.current.login("a@b.c", "password"));
    vi.mocked(webApi.post).mockResolvedValueOnce({ status, data: {} });
    await act(async () => expect(await auth.current.logout()).toBe(true));
    expect(auth.current.user).toBeNull();
  });

  it("restores the session when the connection returns after a boot offline", async () => {
    vi.mocked(webApi.post).mockImplementation(async () => offline());
    await boot();
    expect(session().current.isLoading).toBe(false);
    expect(posts("/api/auth/refresh")).toBe(4);

    vi.mocked(webApi.post).mockResolvedValue(payload("fresh-token"));
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("online"));
    });
    expect(posts("/api/auth/refresh")).toBe(5);
    expect(session().current.accessToken).toBe("fresh-token");
  });

  it.each([
    ["a real 503", async () => ({ status: 503, data: {} })],
    [
      "a lost answer",
      async () => {
        throw new Error("Network Error");
      },
    ],
  ])("does not send refresh again after %s", async (_name, reply) => {
    vi.mocked(webApi.post).mockImplementation(reply);
    await boot();
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      useWakeStore.setState({ lastContact: Date.now() + 1 });
    });
    expect(posts("/api/auth/refresh")).toBe(1);
  });

  it("recovers on the next proof of contact after the wake limit", async () => {
    vi.mocked(webApi.post).mockImplementationOnce(async () =>
      markNotSent({ status: 503, data: {} }),
    );
    await boot();
    expect(posts("/api/auth/refresh")).toBe(1);
    vi.mocked(webApi.post).mockResolvedValue(payload("fresh-token"));
    await act(async () => {
      useWakeStore.setState({ lastContact: Date.now() + 1 });
    });
    expect(posts("/api/auth/refresh")).toBe(2);
    expect(session().current.accessToken).toBe("fresh-token");
  });

  it.each(["login", "logout"] as const)(
    "does not recover after a manual %s",
    async (action) => {
      vi.mocked(webApi.post).mockImplementation(async () => offline());
      await boot();
      vi.mocked(webApi.post).mockResolvedValue(payload("manual-token"));
      const auth = session();
      await act(async () => {
        await auth.current[action]("a@b.c", "password");
      });
      vi.mocked(webApi.post).mockClear();
      await act(async () => {
        window.dispatchEvent(new Event("online"));
      });
      expect(posts("/api/auth/refresh")).toBe(0);
    },
  );
});

describe("the mark of a browser that has signed in", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(webApi.post).mockReset();
  });

  it("is set by a sign-in and survives signing out", async () => {
    expect(hasSignedInBefore()).toBe(false);
    const auth = await signIn();
    expect(hasSignedInBefore()).toBe(true);
    vi.mocked(webApi.post).mockResolvedValueOnce({ status: 204, data: {} });
    await act(() => auth.current.logout());
    expect(hasSignedInBefore()).toBe(true);
  });

  it("is set by a restored session, not by a guest's refusal", async () => {
    const { result } = renderHook(() => useAuth());
    vi.mocked(webApi.post).mockResolvedValueOnce({ status: 401, data: {} });
    await act(() => result.current.refresh());
    expect(hasSignedInBefore()).toBe(false);
    vi.mocked(webApi.post).mockResolvedValueOnce(payload("token"));
    await act(() => result.current.refresh());
    expect(hasSignedInBefore()).toBe(true);
    vi.mocked(webApi.post).mockResolvedValueOnce({ status: 204, data: {} });
    await act(() => result.current.logout());
  });

  it("is not set while the registration waits for the letter", async () => {
    const { result } = renderHook(() => useAuth());
    vi.mocked(webApi.post).mockResolvedValueOnce({
      status: 202,
      data: { status: "verification_required" },
    });
    await act(() => result.current.register("me@example.com", "Abcdef1!"));
    expect(hasSignedInBefore()).toBe(false);
  });
});

describe("the offline list follows the session", () => {
  const KEY = "dropdate:offline-list:v1";
  const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null");

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(webApi.post).mockReset();
  });
  afterEach(async () => {
    const { result } = renderHook(() => useAuth());
    vi.mocked(webApi.post).mockResolvedValue({ status: 204, data: {} });
    await act(() => result.current.logout());
  });

  it("is owned by whoever signs in and goes with a confirmed sign-out", async () => {
    const auth = await signIn();
    expect(stored()).toMatchObject({ userId: "u1" });
    vi.mocked(webApi.post).mockResolvedValueOnce({ status: 204, data: {} });
    await act(() => auth.current.logout());
    expect(stored()).toBeNull();
  });

  const held = () => {
    const sent: string[] = [];
    const answers: Record<string, (value: unknown) => void> = {};
    vi.mocked(webApi.post).mockImplementation((url) => {
      sent.push(String(url));
      return new Promise((resolve) => (answers[String(url)] = resolve));
    });
    return { sent, answers };
  };

  // The answer to a refresh sets a cookie, so none may be on its way together
  // with a sign-out: the browser would be signed in again after a reload.
  it("sends no refresh that is asked for during a sign-out", async () => {
    const auth = await signIn();
    const { sent, answers } = held();
    await act(async () => {
      const leaving = auth.current.logout();
      const late = auth.current.refresh();
      await vi.waitFor(() => expect(sent).toEqual(["/api/auth/logout"]));
      answers["/api/auth/logout"]({ status: 204, data: {} });
      await Promise.all([leaving, late]);
    });
    expect(sent).toEqual(["/api/auth/logout"]);
    expect(auth.current.user).toBeNull();
    expect(stored()).toBeNull();
  });

  it("signs out only after a refresh on its way has been answered", async () => {
    const auth = await signIn();
    const { sent, answers } = held();
    await act(async () => {
      const early = auth.current.refresh();
      const leaving = auth.current.logout();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(sent).toEqual(["/api/auth/refresh"]);
      answers["/api/auth/refresh"](payload("rotated-token"));
      await vi.waitFor(() => expect(sent).toContain("/api/auth/logout"));
      answers["/api/auth/logout"]({ status: 204, data: {} });
      await Promise.all([early, leaving]);
    });
    expect(auth.current.user).toBeNull();
    expect(stored()).toBeNull();
  });

  it("refreshes after a sign-out that got no answer", async () => {
    const auth = await signIn();
    vi.mocked(webApi.post)
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValueOnce(payload("fresh-token"));
    await act(async () => {
      const leaving = auth.current.logout();
      const late = auth.current.refresh();
      expect(await leaving).toBe(false);
      await late;
    });
    expect(auth.current.accessToken).toBe("fresh-token");
    expect(stored()).toMatchObject({ userId: "u1" });
  });

  it.each([401, 403])("goes when a refresh is answered %s", async (status) => {
    const auth = await signIn();
    vi.mocked(webApi.post).mockResolvedValueOnce({ status, data: {} });
    await act(() => auth.current.refresh());
    expect(stored()).toBeNull();
  });

  it("stays when a refresh or a sign-out gets no answer", async () => {
    const auth = await signIn();
    vi.mocked(webApi.post).mockRejectedValue(new Error("Network Error"));
    await act(async () => {
      await auth.current.refresh().catch(() => {});
      expect(await auth.current.logout()).toBe(false);
    });
    expect(stored()).toMatchObject({ userId: "u1" });
  });
});
