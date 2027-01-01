// DropDate's offline mode. What is cached and how to switch the worker off:
// docs/service-worker.md.
//
// Only three things are ever stored: the /offline page, the content-hashed files
// it needs, and the posters of the list it shows. Never /api/*, never a request
// with Authorization, never the HTML of another page.

// To switch the worker off, ship false here and in SERVICE_WORKER_ENABLED
// (src/shared/lib/offlineList.ts). Do not delete this file.
const ENABLED = true;

const BUILD = new URL(self.location.href).searchParams.get("build") || "none";
const SHELL = `dd-shell-${BUILD}`;
const POSTERS = "dd-posters-v1";
const OFFLINE_PAGE = "/offline";
const POSTER_PREFIX = "https://image.tmdb.org/t/p/";
const POSTER_LIMIT = 50;

// Paths of build files as they appear in the HTML, with or without "/_next/".
const BUILD_FILES =
  /static\/(?:chunks|css|media)\/[\w\-./%()[\]@]+?\.(?:js|css|woff2?|ttf|png|jpe?g|svg|webp|gif|ico)\b/g;
const HASHED = /[/.-][0-9a-f]{16}[.-]/;

async function precache() {
  const page = await fetch(OFFLINE_PAGE, {
    cache: "reload",
    credentials: "omit",
  });
  if (page.status !== 200 || page.redirected) {
    throw new Error("the offline page is unavailable");
  }
  const html = await page.clone().text();
  const files = [...new Set(html.match(BUILD_FILES))]
    .filter((path) => HASHED.test(path))
    .map((path) => `/_next/${path}`);
  const cache = await caches.open(SHELL);
  await Promise.all(
    files.map(async (url) => {
      const file = await fetch(url, { credentials: "omit" });
      if (file.status !== 200 || file.redirected) throw new Error(`cannot cache ${url}`);
      await cache.put(url, file);
    }),
  );
  await cache.put(OFFLINE_PAGE, page);
}

async function fromCache(name, request) {
  try {
    const cache = await caches.open(name);
    return await cache.match(request, { ignoreVary: true });
  } catch {
    // Broken storage must not cost the site its scripts while online.
    return undefined;
  }
}

self.addEventListener("install", (event) => {
  if (!ENABLED) {
    self.skipWaiting();
    return;
  }
  // A failed install leaves the previous worker in place.
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = ENABLED ? [SHELL, POSTERS] : [];
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("dd-") && !keep.includes(name))
          .map((name) => caches.delete(name)),
      );
      if (ENABLED) await self.clients.claim();
      else await self.registration.unregister();
    })(),
  );
});

function onFetch(event) {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("authorization")) return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;
    if (request.mode === "navigate") {
      // Always the network; the offline page only when there is no answer.
      event.respondWith(
        fetch(request).catch(
          async () =>
            (await fromCache(SHELL, OFFLINE_PAGE)) ?? Response.error(),
        ),
      );
    } else if (
      url.pathname.startsWith("/_next/static/") &&
      HASHED.test(url.pathname)
    ) {
      event.respondWith(
        fromCache(SHELL, request).then((hit) => hit ?? fetch(request)),
      );
    }
    return;
  }

  if (request.url.startsWith(POSTER_PREFIX)) {
    event.respondWith(
      fromCache(POSTERS, request).then((hit) => hit ?? fetch(request)),
    );
  }
}

// A newer set of posters overtakes the one still being fetched.
let generation = 0;
let queue = Promise.resolve();

async function syncPosters(urls, mine) {
  if (mine !== generation) return;
  const cache = await caches.open(POSTERS);
  for (const request of await cache.keys()) {
    if (!urls.includes(request.url)) await cache.delete(request);
  }
  for (const url of urls) {
    if (mine !== generation) return;
    try {
      if (await cache.match(url, { ignoreVary: true })) continue;
      // "cors" keeps an opaque response, which costs megabytes of quota, out.
      const poster = await fetch(url, {
        mode: "cors",
        credentials: "omit",
        cache: "reload",
      });
      if (mine !== generation) return;
      if (poster.ok && !poster.redirected) await cache.put(url, poster);
    } catch {
      // One poster, or a full quota, must not cost the others.
    }
  }
}

function onMessage(event) {
  const { type, urls } = event.data ?? {};
  if (type !== "posters" || !Array.isArray(urls)) return;
  const wanted = [
    ...new Set(
      urls.filter(
        (url) => typeof url === "string" && url.startsWith(POSTER_PREFIX),
      ),
    ),
  ].slice(0, POSTER_LIMIT);
  const mine = ++generation;
  queue = queue.then(() => syncPosters(wanted, mine)).catch(() => {});
  event.waitUntil(queue);
}

if (ENABLED) {
  self.addEventListener("fetch", onFetch);
  self.addEventListener("message", onMessage);
}
