// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(
  path.join(__dirname, "../../../public/sw.js"),
  "utf8",
);
const ORIGIN = "https://dropdate.test";
const POSTER = (n: number) => `https://image.tmdb.org/t/p/w185/${n}.jpg`;

const JS = "static/chunks/app/offline/page-0123456789abcdef.js";
const CSS = "static/css/fedcba9876543210.css";
const HTML = `<link href="/_next/${CSS}"><script src="/_next/${JS}"></script>
  <script>self.__next_f.push("${JS}")</script><img src="/logo.svg">`;

type Handler = (event: any) => void;

function load({
  enabled = true,
  build = "b2",
  network = async (url: string) =>
    new Response(url === "/offline" ? HTML : "file"),
} = {}) {
  const stores = new Map<string, Map<string, Response>>();
  const key = (request: string | { url: string }) =>
    typeof request === "string" ? request : request.url;
  const caches = {
    open: vi.fn(async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        match: async (request: string | Request) =>
          store.get(key(request).replace(ORIGIN, ""))?.clone(),
        put: async (request: string, response: Response) => {
          store.set(request, response);
        },
        delete: async (request: { url: string }) => store.delete(request.url),
        keys: async () => [...store.keys()].map((url) => ({ url })),
      };
    }),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const handlers: Record<string, Handler> = {};
  const self = {
    location: new URL(`${ORIGIN}/sw.js?build=${build}`),
    addEventListener: (type: string, handler: Handler) => {
      handlers[type] = handler;
    },
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}) },
    registration: { unregister: vi.fn(async () => true) },
  };
  const fetch = vi.fn(async (input: string | { url: string }, _init?: object) =>
    network(key(input)),
  );
  const code = enabled
    ? source
    : source.replace("const ENABLED = true;", "const ENABLED = false;");
  new Function("self", "caches", "fetch", code)(self, caches, fetch);

  const dispatch = async (type: string, event: object = {}) => {
    const waits: Promise<unknown>[] = [];
    handlers[type]?.({
      ...event,
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
  };
  /** What the worker answers with; undefined when it stays out of the way. */
  const respond = (
    url: string,
    init: { method?: string; mode?: string; headers?: HeadersInit } = {},
  ) => {
    let answer: Promise<Response> | undefined;
    handlers.fetch?.({
      request: {
        url: new URL(url, ORIGIN).href,
        method: init.method ?? "GET",
        mode: init.mode ?? "no-cors",
        headers: new Headers(init.headers),
      },
      respondWith: (p: Promise<Response>) => (answer = p),
    });
    return answer;
  };
  const stored = () =>
    Object.fromEntries(
      [...stores].map(([name, entries]) => [name, [...entries.keys()]]),
    );
  return { stores, caches, self, fetch, dispatch, respond, stored, handlers };
}

const posters = (worker: ReturnType<typeof load>, urls: unknown[]) =>
  worker.dispatch("message", { data: { type: "posters", urls } });

describe("service worker", () => {
  it("stores the offline page and its hashed files only, without credentials", async () => {
    const worker = load();
    await worker.dispatch("install");
    expect(worker.stored()).toEqual({
      "dd-shell-b2": [`/_next/${CSS}`, `/_next/${JS}`, "/offline"],
    });
    for (const [, init] of worker.fetch.mock.calls) {
      expect(init).toMatchObject({ credentials: "omit" });
    }
    expect(worker.self.skipWaiting).toHaveBeenCalled();
  });

  it.each([
    ["the page answers an error", () => new Response("", { status: 503 })],
    [
      "a file is missing",
      (url: string) =>
        url === "/offline"
          ? new Response(HTML)
          : new Response("", { status: 404 }),
    ],
  ])("fails to install when %s", async (_, answer) => {
    const worker = load({ network: async (url) => answer(url) });
    await expect(worker.dispatch("install")).rejects.toThrow();
    expect(worker.self.skipWaiting).not.toHaveBeenCalled();
    expect(worker.stored()["dd-shell-b2"] ?? []).not.toContain("/offline");
  });

  it("leaves the API, authorized requests, writes and other data alone", async () => {
    const worker = load();
    await worker.dispatch("install");
    expect(worker.respond("/api/saved")).toBeUndefined();
    expect(worker.respond("/api/health", { mode: "navigate" })).toBeUndefined();
    expect(
      worker.respond("/saved", {
        mode: "navigate",
        headers: { authorization: "Bearer x" },
      }),
    ).toBeUndefined();
    expect(worker.respond(`/_next/${JS}`, { method: "POST" })).toBeUndefined();
    expect(worker.respond("/saved?_rsc=1")).toBeUndefined();
    expect(worker.respond("/logo.svg")).toBeUndefined();
    expect(worker.respond("https://elsewhere.test/a.jpg")).toBeUndefined();
  });

  it("takes pages from the network and stores none of them", async () => {
    let online = true;
    const worker = load({
      network: async (url) => {
        if (url === "/offline") return new Response(HTML);
        if (url.endsWith("/saved")) {
          if (!online) throw new TypeError("Failed to fetch");
          return new Response("my page", { status: 500 });
        }
        return new Response("file");
      },
    });
    await worker.dispatch("install");
    const before = worker.stored();

    // A server's error page is shown as it is.
    const page = await worker.respond("/saved", { mode: "navigate" })!;
    expect([page.status, await page.text()]).toEqual([500, "my page"]);
    online = false;
    const fallback = await worker.respond("/saved", { mode: "navigate" })!;
    expect(await fallback.text()).toBe(HTML);
    expect(worker.stored()).toEqual(before);
  });

  it("answers a build file from the cache and does not add new ones", async () => {
    const worker = load();
    await worker.dispatch("install");
    worker.fetch.mockClear();
    await worker.respond(`/_next/${JS}`);
    expect(worker.fetch).not.toHaveBeenCalled();
    await worker.respond("/_next/static/chunks/other-1111111111111111.js");
    expect(worker.fetch).toHaveBeenCalledTimes(1);
    expect(worker.stored()["dd-shell-b2"]).toHaveLength(3);
  });

  it("removes the caches of older releases and takes over", async () => {
    const worker = load();
    for (const name of ["dd-shell-b1", "dd-posters-v1", "someone-else"]) {
      worker.stores.set(name, new Map());
    }
    await worker.dispatch("install");
    await worker.dispatch("activate");
    expect([...worker.stores.keys()].sort()).toEqual([
      "dd-posters-v1",
      "dd-shell-b2",
      "someone-else",
    ]);
    expect(worker.self.clients.claim).toHaveBeenCalled();
  });

  it("keeps at most 50 posters, from TMDB only, and drops the rest", async () => {
    const worker = load();
    await posters(worker, [POSTER(900)]);
    await posters(worker, [
      "https://elsewhere.test/x.jpg",
      7,
      ...Array.from({ length: 60 }, (_, n) => POSTER(n)),
    ]);
    const kept = worker.stored()["dd-posters-v1"];
    expect(kept).toHaveLength(50);
    expect(kept[0]).toBe(POSTER(0));
    expect(kept).not.toContain(POSTER(900));
    for (const [, init] of worker.fetch.mock.calls) {
      expect(init).toMatchObject({ mode: "cors", credentials: "omit" });
    }
  });

  it("keeps the other posters when one of them fails", async () => {
    const worker = load({
      network: async (url) => {
        if (url === POSTER(1)) throw new TypeError("Failed to fetch");
        return new Response("", { status: url === POSTER(2) ? 404 : 200 });
      },
    });
    await posters(worker, [POSTER(1), POSTER(2), POSTER(3)]);
    expect(worker.stored()["dd-posters-v1"]).toEqual([POSTER(3)]);
  });

  it("stores nothing that arrives after a newer set, as on sign-out", async () => {
    let arrive!: (response: Response) => void;
    const worker = load({
      network: () => new Promise((resolve) => (arrive = resolve)),
    });
    const first = posters(worker, [POSTER(1), POSTER(2)]);
    await vi.waitFor(() => expect(arrive).toBeTypeOf("function"));
    const second = posters(worker, []);
    arrive(new Response("poster"));
    await Promise.all([first, second]);
    expect(worker.stored()["dd-posters-v1"]).toEqual([]);
    expect(worker.fetch).toHaveBeenCalledTimes(1);
  });

  it("switched off, clears everything and unregisters itself", async () => {
    const worker = load({ enabled: false });
    worker.stores.set("dd-shell-b1", new Map());
    worker.stores.set("dd-posters-v1", new Map());
    await worker.dispatch("install");
    await worker.dispatch("activate");
    expect(worker.self.skipWaiting).toHaveBeenCalled();
    expect([...worker.stores.keys()]).toEqual([]);
    expect(worker.self.registration.unregister).toHaveBeenCalled();
    expect(worker.handlers.fetch).toBeUndefined();
    expect(worker.handlers.message).toBeUndefined();
  });

  it("does not take what a redirect led to for a file or a poster", async () => {
    const redirected = (body: string) =>
      Object.defineProperty(new Response(body), "redirected", { value: true });
    const worker = load({
      network: async (url) =>
        url === "/offline" ? new Response(HTML) : redirected("<html>"),
    });
    await expect(worker.dispatch("install")).rejects.toThrow("cannot cache");
    await posters(worker, [POSTER(1)]);
    expect(Object.values(worker.stored()).flat()).toEqual([]);
  });

  it("goes to the network when the browser's storage is broken", async () => {
    const worker = load();
    worker.caches.open.mockRejectedValue(new Error("UnknownError"));
    for (const url of [`/_next/${JS}`, POSTER(1)]) {
      expect(await (await worker.respond(url))!.text()).toBe("file");
    }
  });
});
