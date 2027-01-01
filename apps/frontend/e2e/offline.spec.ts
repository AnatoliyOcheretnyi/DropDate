import {
  expect,
  test as base,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

// context.setOffline does not reliably reach the worker's own requests, so the
// site is opened through a relay that can be cut.
type Link = { down: boolean; cut: () => void };

const test = base.extend<{ link: Link }>({
  link: [
    async ({}, use) => {
      const sockets = new Set<Socket>();
      const link: Link = {
        down: false,
        cut() {
          link.down = true;
          sockets.forEach((socket) => socket.destroy());
        },
      };
      const port = Number(process.env.PLAYWRIGHT_PORT || "3000");
      const relay = createServer((client) => {
        if (link.down) return client.destroy();
        const upstream = connect(port, "127.0.0.1");
        for (const [from, to] of [
          [client, upstream],
          [upstream, client],
        ]) {
          sockets.add(from);
          from.on("error", () => to.destroy());
          from.on("close", () => sockets.delete(from));
          from.pipe(to);
        }
      });
      await new Promise<void>((done) => relay.listen(0, "127.0.0.1", done));
      base.info().annotations.push({
        type: "relay",
        description: `http://127.0.0.1:${(relay.address() as AddressInfo).port}`,
      });
      await use(link);
      sockets.forEach((socket) => socket.destroy());
      relay.close();
    },
    { auto: true },
  ],
  baseURL: async ({ link: _ }, use) => {
    await use(
      base.info().annotations.find((note) => note.type === "relay")!.description,
    );
  },
});

// The worker is registered by a production build only.
test.skip(!process.env.CI, "needs a production build: build, then CI=1");
test.use({ serviceWorkers: "allow" });

const POSTER = "https://image.tmdb.org/t/p/w185/dune.png";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==",
  "base64",
);
const user = { id: "u1", email: "viewer@example.com", username: "viewer" };
const LONG =
  "Надзвичайно довга назва майбутньої прем’єри, яка не вміщується в один рядок";

/** A stand-in backend. The context sees the worker's own requests too. */
async function stub(context: BrowserContext, link: Link) {
  const server = { asleep: false, signedIn: false };
  await context.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    // A cut link must stop the requests the stub would answer itself, too.
    if (link.down) return route.abort("internetdisconnected");
    if (server.asleep) return route.fulfill({ status: 502, json: {} });
    if (path === "/api/auth/login") {
      server.signedIn = true;
      return route.fulfill({ json: { user, accessToken: "t" } });
    }
    if (path === "/api/auth/logout") {
      server.signedIn = false;
      return route.fulfill({ json: {} });
    }
    if (path === "/api/auth/refresh") {
      return server.signedIn
        ? route.fulfill({ json: { user, accessToken: "t" } })
        : route.fulfill({ status: 401, json: {} });
    }
    if (path === "/api/saved") {
      return route.fulfill({
        json: {
          items: [
            {
              id: "tmdb:1:movie",
              tmdbId: 1,
              mediaType: "movie",
              type: "movie",
              title: LONG,
              nextRelease: "2099-07-01T12:00:00Z",
              source: "tmdb",
              status: "upcoming",
              posterUrl: "https://image.tmdb.org/t/p/w500/dune.png",
              listTypes: ["follow"],
            },
          ],
        },
      });
    }
    return route.fulfill({ json: {} });
  });
  await context.route("https://image.tmdb.org/**", (route) =>
    link.down
      ? route.abort("internetdisconnected")
      : route.fulfill({
          contentType: "image/png",
          headers: { "access-control-allow-origin": "*" },
          body: PNG,
        }),
  );
  return server;
}

/** Everything the browser keeps for the worker, by cache name. */
const cached = (page: Page) =>
  page.evaluate(async () => {
    const result: Record<string, string[]> = {};
    for (const name of await caches.keys()) {
      const keys = await (await caches.open(name)).keys();
      result[name] = keys.map((request) => {
        const url = new URL(request.url);
        return url.origin === location.origin ? url.pathname : url.href;
      });
    }
    return result;
  });

/** The relay carries the requests; setOffline tells the page about it. */
async function setNetwork(
  context: BrowserContext,
  link: Link,
  online: boolean,
) {
  if (online) link.down = false;
  else link.cut();
  await context.setOffline(!online);
}

/** The first visit, then a sign-in in the same tab without a reload. */
async function signInOnFirstVisit(page: Page) {
  // A page with the header and few requests; the header reads the saved list.
  await page.goto("/changelog");
  // Not waitForFunction: it needs eval, which the site's CSP forbids.
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await page
    .getByRole("button", { name: "Увійти", exact: true })
    .locator("visible=true")
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="email"]').fill(user.email);
  await dialog.locator('input[type="password"]').fill("test-password");
  await dialog.locator('input[type="password"]').press("Enter");
  await expect
    .poll(async () => (await cached(page))["dd-posters-v1"])
    .toEqual([POSTER]);
}

const heading = (page: Page) => page.getByRole("heading", { level: 1 });

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() !== "error") return;
    // A request that fails without a network is what this spec is about.
    if (/Failed to load resource|net::ERR_|Failed to fetch/.test(text)) return;
    errors.push(text);
  });
  return errors;
}

async function fits(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  for (const button of await page.locator("main.offline-page button").all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
}

test("without a network: the saved list, the game, and the way back", async ({
  page,
  context,
  link,
}, testInfo) => {
  const server = await stub(context, link);
  const errors = watchErrors(page);
  await signInOnFirstVisit(page);

  await setNetwork(context, link, false);
  await expect(page.locator(".offline-notice")).toHaveText(
    "Немає мережі. Зміни можуть не зберегтися.",
  );
  // The strip moves the header down instead of lying on it.
  const strip = (await page.locator(".offline-notice").boundingBox())!;
  const header = (await page.locator(".site-header").boundingBox())!;
  expect(header.y).toBeGreaterThanOrEqual(strip.y + strip.height - 1);
  // A link inside the open page, which Next turns into a page load.
  await page
    .locator(".site-footer")
    .getByRole("link", { name: "Приватність" })
    .click();
  await expect(heading(page)).toHaveText("Немає мережі");
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByText(LONG)).toBeVisible();
  await expect(page.getByText(/1 лип/)).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator(".offline-item img")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);
  await expect(
    page.getByRole("button", { name: "Спробувати ще" }),
  ).toBeVisible();

  const width = page.viewportSize()!.width;
  await page.screenshot({
    path: testInfo.outputPath(`offline-${width}.png`),
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await fits(page);
  await page.getByRole("button", { name: "Зіграти" }).click();
  await expect(page.getByRole("button", { name: "Стрибнути" })).toBeVisible();
  await fits(page);
  await page.screenshot({
    path: testInfo.outputPath("offline-game-320.png"),
    fullPage: true,
  });

  // Addresses the page knows nothing about, opened directly.
  for (const path of ["/title/movie/7?x=1", "/auth/verify?token=abc"]) {
    await page.goto(path);
    await expect(heading(page)).toHaveText("Немає мережі");
    await expect(page.getByText(LONG)).toBeVisible();
  }

  const kept = await cached(page);
  expect(Object.keys(kept).sort()).toEqual([
    "dd-posters-v1",
    expect.stringMatching(/^dd-shell-/),
  ]);
  const files = Object.entries(kept).find(([name]) =>
    name.startsWith("dd-shell-"),
  )![1];
  for (const file of files) {
    expect(file).toMatch(/^\/offline$|^\/_next\/static\/.*[0-9a-f]{16}/);
  }
  expect(kept["dd-posters-v1"]).toEqual([POSTER]);

  await setNetwork(context, link, true);
  await expect(heading(page)).toHaveText("Мережа повернулась");
  await page.getByRole("button", { name: "Повернутися" }).click();
  await expect(page.locator("main.offline-page")).toHaveCount(0);
  await expect(page).toHaveURL(/\/auth\/verify\?token=abc$/);
  expect(errors).toEqual([]);
});

test("the network returns while the server sleeps: nothing covers the page", async ({
  page,
  context,
  link,
}, testInfo) => {
  const server = await stub(context, link);
  await signInOnFirstVisit(page);
  await setNetwork(context, link, false);
  await page.goto("/privacy");
  // The heading says it here, so the strip does not say it once more.
  await expect(heading(page)).toHaveText("Немає мережі");
  await expect(page.locator(".offline-notice")).toBeHidden();
  await page.getByRole("button", { name: "Зіграти" }).click();
  await page.getByRole("button", { name: "Стрибнути" }).click();

  server.asleep = true;
  await setNetwork(context, link, true);
  await expect(heading(page)).toHaveText("Мережа повернулась");
  // Past the grace period after which the wake overlay would open.
  await page.waitForTimeout(6000);
  await expect(page.locator(".coldstart")).toHaveCount(0);
  await expect(page.locator(".coldstart__game")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Повернутися" }),
  ).toBeEnabled();

  await page.screenshot({
    path: testInfo.outputPath(`offline-back-${page.viewportSize()!.width}.png`),
  });

  await page.getByRole("button", { name: "Повернутися" }).click();
  await expect(page.locator(".coldstart")).toBeVisible();
});

test("signing out takes the list and its posters off the device", async ({
  page,
  context,
  link,
}, testInfo) => {
  // The desktop header's menu: on a phone the same code runs behind /profile.
  test.skip(testInfo.project.name !== "chromium", "uses the desktop menu");
  const server = await stub(context, link);
  await signInOnFirstVisit(page);
  const list = () =>
    page.evaluate(() => localStorage.getItem("dropdate:offline-list:v1"));
  expect(await list()).toContain("Надзвичайно довга назва");

  await page.goto("/profile");
  await page
    .getByRole("button", { name: "Профіль", exact: true })
    .locator("visible=true")
    .first()
    .click();
  await page
    .getByRole("button", { name: /Вийти/ })
    .or(page.getByRole("menuitem", { name: /Вийти/ }))
    .locator("visible=true")
    .first()
    .click();

  await expect.poll(list).toBeNull();
  await expect
    .poll(async () => (await cached(page))["dd-posters-v1"] ?? [])
    .toEqual([]);

  await setNetwork(context, link, false);
  await page.goto("/saved");
  await expect(
    page.getByText("На цьому пристрої поки немає збереженого списку."),
  ).toBeVisible();
});

test("a guest's own list and its posters are there without a network", async ({
  page,
  context,
  link,
}) => {
  await stub(context, link);
  await page.addInitScript(() =>
    localStorage.setItem(
      "dropdate:guest-saves:v1",
      JSON.stringify({
        v: 1,
        items: [
          {
            tmdbId: 9,
            mediaType: "movie",
            title: "Гостьовий фільм",
            status: "upcoming",
            nextRelease: "2099-07-01",
            posterUrl: "https://image.tmdb.org/t/p/w500/dune.png",
            listTypes: ["watchlist"],
            at: Date.now(),
          },
        ],
      }),
    ),
  );
  await page.goto("/changelog");
  await expect
    .poll(async () => (await cached(page))["dd-posters-v1"])
    .toEqual([POSTER]);
  await setNetwork(context, link, false);
  await page.goto("/saved");
  await expect(heading(page)).toHaveText("Немає мережі");
  await expect(page.getByText("Гостьовий фільм")).toBeVisible();
});

test("a new release replaces the cache of the old one", async ({
  page,
  context,
  link,
}) => {
  await stub(context, link);
  await page.goto("/changelog");
  const shells = async () =>
    Object.keys(await cached(page)).filter((name) => name.includes("shell"));
  await expect.poll(async () => (await shells()).length).toBe(1);
  const old = await shells();

  await page.evaluate(() =>
    navigator.serviceWorker.register("/sw.js?build=next", {
      updateViaCache: "none",
    }),
  );
  await expect.poll(shells).toEqual(["dd-shell-next"]);
  expect(old).not.toEqual(["dd-shell-next"]);
});
