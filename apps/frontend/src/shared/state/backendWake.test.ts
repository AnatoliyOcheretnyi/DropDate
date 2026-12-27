import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backendFetch } from "../api/backendFetch";
import { webQueryClient } from "../api/queryClient";
import { isNotSent, resetBackendWake, useWakeStore } from "./backendWake";

type Reply = number | "network" | "pending";

const calls: string[] = [];
let health: () => Reply;
let app: (url: string) => Reply | Promise<Response>;

const answer = (reply: Reply, signal?: AbortSignal | null) => {
  if (reply === "network") {
    return Promise.reject(new TypeError("Failed to fetch"));
  }
  if (reply === "pending") {
    return new Promise<Response>((_, reject) => {
      signal?.addEventListener("abort", () =>
        reject(new DOMException("Aborted", "AbortError")),
      );
    });
  }
  return Promise.resolve(new Response("{}", { status: reply }));
};

const sent = (url: string) => calls.filter((call) => call === url).length;
const status = () => useWakeStore.getState().status;
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const goOffline = (offline: boolean) =>
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(!offline);

/** A backend that sleeps until wake() is called. */
function sleeping() {
  let asleep = true;
  health = () => (asleep ? 503 : 200);
  app = () => (asleep ? 503 : 200);
  return { wake: () => (asleep = false) };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetBackendWake();
  calls.length = 0;
  health = () => 200;
  app = () => 200;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    calls.push(url);
    const reply = url === "/api/health" ? health() : app(url);
    return reply instanceof Promise ? reply : answer(reply, init?.signal);
  });
});

afterEach(() => {
  webQueryClient.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("requests and a sleeping backend", () => {
  it("shows nothing for a slow request while the health check answers", async () => {
    app = () =>
      new Promise((resolve) =>
        setTimeout(() => resolve(new Response("{}")), 8000),
      );
    const seen: string[] = [];
    const stop = useWakeStore.subscribe((state) => seen.push(state.status));
    const request = backendFetch("/api/vibe", { method: "POST" });
    await advance(8000);
    expect((await request).status).toBe(200);
    expect(seen).not.toContain("waking");
    expect(sent("/api/vibe")).toBe(1);
    stop();
  });

  it("shows one overlay for several requests and repeats each read once", async () => {
    const server = sleeping();
    let shown = 0;
    const stop = useWakeStore.subscribe((next, previous) => {
      if (next.status === "waking" && previous.status !== "waking") shown += 1;
    });
    const first = backendFetch("/api/home");
    const second = backendFetch("/api/popular");
    await advance(1199);
    expect(status()).toBe("idle");
    await advance(2);
    expect(status()).toBe("waking");
    server.wake();
    await advance(5000);
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(sent("/api/home")).toBe(2);
    expect(sent("/api/popular")).toBe(2);
    expect(shown).toBe(1);
    expect(status()).toBe("idle");
    stop();
  });

  it("sends a repeatable write again, and a 'once' write never", async () => {
    let awake = false;
    health = () => (awake ? 200 : 503);
    app = () => (awake ? 200 : 502);
    useWakeStore.setState({ lastContact: Date.now() });
    const repeat = backendFetch("/api/saved", {
      method: "POST",
      wake: "repeat",
    });
    const once = backendFetch("/api/social/lists", { method: "POST" });
    await advance(10);
    expect((await once).status).toBe(502);
    awake = true;
    await advance(5000);
    expect((await repeat).status).toBe(200);
    expect(sent("/api/saved")).toBe(2);
    expect(sent("/api/social/lists")).toBe(1);
  });

  it("holds a 'once' write after a long silence and sends it once, when awake", async () => {
    const server = sleeping();
    const login = backendFetch("/api/auth/login", { method: "POST" });
    await advance(20_000);
    expect(status()).toBe("waking");
    expect(sent("/api/auth/login")).toBe(0);
    server.wake();
    await advance(6000);
    expect((await login).status).toBe(200);
    expect(useWakeStore.getState().ended).toBe("awake");
    expect(sent("/api/auth/login")).toBe(1);
  });

  it("returns a 504 that arrives after the wake for 'once', and repeats a read", async () => {
    app = () =>
      sent("/api/auth/login") + sent("/api/home") > 2
        ? 200
        : new Promise((resolve) =>
            setTimeout(
              () => resolve(new Response("{}", { status: 504 })),
              15_000,
            ),
          );
    let awake = false;
    health = () => (awake ? 200 : 503);
    useWakeStore.setState({ lastContact: Date.now() });
    const once = backendFetch("/api/auth/login", { method: "POST" });
    const read = backendFetch("/api/home");
    await advance(3000);
    expect(status()).toBe("waking");
    awake = true;
    await advance(20_000);
    expect((await once).status).toBe(504);
    expect((await read).status).toBe(200);
    expect(sent("/api/auth/login")).toBe(1);
    expect(sent("/api/home")).toBe(2);
  });

  it.each([400, 401, 404, 500])("leaves a %s as it is", async (code) => {
    app = () => code;
    expect((await backendFetch("/api/home")).status).toBe(code);
    expect(calls).toEqual(["/api/home"]);
    expect(status()).toBe("idle");
  });

  it("leaves a 502 of a live backend as it is", async () => {
    app = () => 502;
    expect((await backendFetch("/api/home")).status).toBe(502);
    expect(sent("/api/home")).toBe(1);
  });

  it("shows no overlay without a connection", async () => {
    app = () => "network";
    health = () => "network";
    const request = expect(backendFetch("/api/home")).rejects.toThrow(
      "Failed to fetch",
    );
    await advance(600);
    await request;
    expect(sent("/api/home")).toBe(1);
    expect(status()).toBe("idle");
  });

  it("rejects an aborted request at once while it is held", async () => {
    sleeping();
    const controller = new AbortController();
    const held = expect(
      backendFetch("/api/taste", {
        method: "POST",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await advance(3000);
    controller.abort();
    await held;
    expect(sent("/api/taste")).toBe(0);
  });

  it.each([false, true])(
    "shows no overlay when the connection drops before it opens (late answer: %s)",
    async (answered) => {
      health = () => 503;
      app = (url) =>
        url === "/api/trending"
          ? new Promise((resolve) =>
              setTimeout(() => resolve(new Response("{}")), 500),
            )
          : 503;
      const seen: string[] = [];
      const stop = useWakeStore.subscribe((state) => seen.push(state.status));
      if (answered) void backendFetch("/api/trending");
      const failed = backendFetch("/api/upcoming");
      await advance(600);
      health = () => "network";
      app = () => "network";
      if (!answered) goOffline(true);
      await advance(10_000);
      expect(seen).not.toContain("waking");
      expect((await failed).status).toBe(503);
      stop();
    },
  );

  it("shows no overlay when the connection drops while health is asked again", async () => {
    health = () => 503;
    app = (url) =>
      url === "/api/trending"
        ? new Promise((resolve) =>
            setTimeout(() => resolve(new Response("{}")), 500),
          )
        : 503;
    const seen: string[] = [];
    const stop = useWakeStore.subscribe((state) => seen.push(state.status));
    void backendFetch("/api/trending");
    const failed = backendFetch("/api/upcoming");
    await advance(600);
    health = () => "pending";
    await advance(1400);
    goOffline(true);
    await advance(3000);
    expect(seen).not.toContain("waking");
    expect((await failed).status).toBe(503);
    stop();
  });

  it.each<[string, number, boolean]>([
    ["answers", 200, false],
    ["still sleeps", 503, true],
  ])(
    "asks health again before showing, after a late answer: it %s",
    async (_name, again, shown) => {
      health = () => 503;
      app = (url) =>
        url === "/api/trending"
          ? new Promise((resolve) =>
              setTimeout(() => resolve(new Response("{}")), 500),
            )
          : 503;
      const seen: string[] = [];
      const stop = useWakeStore.subscribe((state) => seen.push(state.status));
      const quick = backendFetch("/api/trending");
      const failed = backendFetch("/api/upcoming");
      await advance(600);
      health = () => again;
      app = () => again;
      await advance(700);
      expect(seen.includes("waking")).toBe(shown);
      health = () => 200;
      app = () => 200;
      await advance(10_000);
      expect((await quick).status).toBe(200);
      expect((await failed).status).toBe(200);
      stop();
    },
  );

  it("ignores analytics", async () => {
    app = () => 503;
    await backendFetch("/api/events", { method: "POST" });
    await advance(5000);
    expect(calls).toEqual(["/api/events"]);
  });
});

describe("the wake limit and lost connections", () => {
  it("answers held requests with a marked 503 and stays quiet for a retry", async () => {
    sleeping();
    const held = backendFetch("/api/social/lists", { method: "POST" });
    await advance(180_000);
    const response = await held;
    expect(response.status).toBe(503);
    expect(isNotSent(response)).toBe(true);
    expect(sent("/api/social/lists")).toBe(0);
    expect(status()).toBe("idle");

    expect(useWakeStore.getState().ended).toBe("limit");
    const retry = backendFetch("/api/home");
    await advance(5000);
    expect(isNotSent(await retry)).toBe(false);
    expect(sent("/api/home")).toBe(1);
    expect(status()).toBe("idle");
  });

  it("does not send a 'once' request offline", async () => {
    goOffline(true);
    const error = await backendFetch("/api/auth/logout", {
      method: "POST",
    }).catch((reason) => reason);
    expect(error).toBeInstanceOf(TypeError);
    expect(isNotSent(error)).toBe(true);
    expect(calls).toEqual([]);
  });

  it("closes the overlay when the connection is lost while waking", async () => {
    sleeping();
    const held = backendFetch("/api/taste", { method: "POST" }).catch(
      (reason) => reason,
    );
    await advance(3000);
    expect(status()).toBe("waking");
    goOffline(true);
    await advance(5000);
    expect(isNotSent(await held)).toBe(true);
    expect(status()).toBe("idle");
    expect(useWakeStore.getState().ended).toBe("offline");
    expect(sent("/api/taste")).toBe(0);
  });

  it("does not mark a 503 of the server", async () => {
    app = () => 503;
    useWakeStore.setState({ lastContact: Date.now() });
    expect(
      isNotSent(await backendFetch("/api/taste", { method: "POST" })),
    ).toBe(false);
  });
});

describe("queries after a wake", () => {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client: webQueryClient },
      children,
    );

  it("refetches empty data that looked fresh, and does not send a held query twice", async () => {
    const server = sleeping();
    const home = vi.fn(async () => ["title"]);
    const { result } = renderHook(
      () => ({
        home: useQuery({
          queryKey: ["home"],
          queryFn: home,
          initialData: [] as string[],
          staleTime: 600_000,
        }),
        held: useQuery({
          queryKey: ["held"],
          queryFn: async () => (await backendFetch("/api/popular")).status,
        }),
      }),
      { wrapper },
    );
    await advance(3000);
    expect(home).not.toHaveBeenCalled();
    server.wake();
    await advance(6000);
    expect(result.current.home.data).toEqual(["title"]);
    expect(result.current.held.data).toBe(200);
    expect(sent("/api/popular")).toBe(2);
  });
});
