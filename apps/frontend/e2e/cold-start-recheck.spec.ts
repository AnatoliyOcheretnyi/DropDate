import { expect, test, type Page } from "@playwright/test";

const session = {
  accessToken: "token",
  user: { id: "u1", email: "viewer@example.com", username: "viewer" },
};

async function signedIn(page: Page) {
  const state = { signedIn: true, logoutStatus: 503, logouts: 0 };
  await page.route(/\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/refresh") {
      await route.fulfill(
        state.signedIn ? { json: session } : { status: 401, json: {} },
      );
    } else if (path === "/api/auth/logout") {
      state.logouts++;
      if (state.logoutStatus === 200) state.signedIn = false;
      await route.fulfill({ status: state.logoutStatus, json: {} });
    } else {
      await route.fulfill({
        json: { items: [], results: [], movies: [], series: [], status: "ok" },
      });
    }
  });
  return state;
}

async function signOutFromHeader(page: Page) {
  await page.locator(".profile-btn, [aria-haspopup='menu']").locator("visible=true").first().click();
  await page.getByRole("menuitem", { name: "Вийти" }).click();
}

test("an unconfirmed sign-out says so, keeps the session and is sent once", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "header menu is covered by the mobile navigation");
  const server = await signedIn(page);
  await page.goto("/changelog");
  await signOutFromHeader(page);

  const message = page.getByText("Не вдалося вийти. Спробуй ще раз.");
  await expect(message).toBeVisible();
  // The stack ignores the pointer, which would also hide it from the hit test.
  await page.addStyleTag({ content: ".toast-stack { pointer-events: auto !important }" });
  const box = (await message.boundingBox())!;
  expect(
    await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest(".toast"),
      [box.x + box.width / 2, box.y + box.height / 2],
    ),
  ).toBe(true);
  expect(server.logouts).toBe(1);

  await page.reload();
  server.logoutStatus = 200;
  await signOutFromHeader(page);
  await expect(
    page.getByRole("button", { name: "Увійти" }).locator("visible=true").first(),
  ).toBeVisible();
  expect(server.logouts).toBe(2);
});

test("the profile settings sign-out shows the message and stays on the profile", async ({
  page,
}, testInfo) => {
  const server = await signedIn(page);
  await page.goto("/profile");
  await page.getByRole("button", { name: /Налаштування/ }).locator("visible=true").first().click();
  await page.getByRole("button", { name: "Вийти" }).locator("visible=true").first().click();

  const message = page.getByText("Не вдалося вийти. Спробуй ще раз.");
  await expect(message).toBeVisible();
  // The stack ignores the pointer, which would also hide it from the hit test.
  await page.addStyleTag({ content: ".toast-stack { pointer-events: auto !important }" });
  const box = (await message.boundingBox())!;
  expect(
    await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest(".toast"),
      [box.x + box.width / 2, box.y + box.height / 2],
    ),
  ).toBe(true);
  expect(new URL(page.url()).pathname).toBe("/profile");
  expect(server.logouts).toBe(1);
});

test("one failed health check followed by answers does not raise the overlay", async ({
  page,
}) => {
  let pings = 0;
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector(".coldstart")) {
        (window as unknown as { flashed: boolean }).flashed = true;
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.route(/\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/health") {
      await route.fulfill({ status: ++pings === 1 ? 503 : 200, json: {} });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    await route.fulfill(
      path === "/api/auth/refresh"
        ? { status: 401, json: {} }
        : { json: { list: { Name: "Список" }, items: [] } },
    );
  });
  await page.goto("/shared/abc");
  await expect(page.getByRole("heading", { name: "Список" })).toBeVisible();
  await page.waitForTimeout(4000);
  expect(pings).toBeGreaterThan(0);
  expect(
    await page.evaluate(() => !!(window as unknown as { flashed?: boolean }).flashed),
  ).toBe(false);
});

test("the sign-out message outlives a wake longer than the message itself", async ({
  page,
}, testInfo) => {
  const server = await signedIn(page);
  let asleep = false;
  await page.route(/\/api\/health$/, (route) =>
    route.fulfill({ status: asleep ? 503 : 200, json: {} }),
  );
  await page.clock.install();
  await page.goto("/profile");
  await page.getByRole("button", { name: /Налаштування/ }).locator("visible=true").first().click();

  // The server was heard from a moment ago, so the logout is sent at once.
  asleep = true;
  await page.getByRole("button", { name: "Вийти" }).locator("visible=true").first().click();
  const overlay = page.locator(".coldstart");
  await page.clock.runFor(3000);
  await expect(overlay).toBeVisible();
  await page.clock.runFor(60_000);
  await expect(overlay).toBeVisible();

  asleep = false;
  // Step by step: one long jump would also run out the message's own time.
  for (let step = 0; step < 30 && (await overlay.count()) > 0; step++) {
    await page.clock.runFor(1000);
  }
  await expect(overlay).toHaveCount(0);
  const message = page.getByText("Не вдалося вийти. Спробуй ще раз.");
  // The clock keeps running in real time too, so this is read right away.
  await expect(message).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("after-wake.png") });
  expect(server.logouts).toBe(1);

  await page.clock.runFor(10_000);
  await expect(message).toHaveCount(0);
});

test("opening the bell marks what the fresh list shows, not the old one", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "the bell is covered by the mobile navigation");
  await signedIn(page);
  const items = ["n1"];
  const marked: unknown[] = [];
  let fails = false;
  await page.route(/\/api\/notifications/, async (route) => {
    if (route.request().method() === "POST") {
      marked.push(route.request().postDataJSON());
      await route.fulfill({ status: 204 });
      return;
    }
    if (fails) return route.fulfill({ status: 500, json: {} });
    await route.fulfill({
      json: {
        unreadCount: items.length,
        items: items.map((id) => ({
          id,
          tmdbId: 1,
          mediaType: "movie",
          title: id,
          eventType: "movie_release",
          eventKey: id,
          createdAt: "2026-01-01T00:00:00Z",
        })),
      },
    });
  });
  const listed = page.waitForResponse("**/api/notifications");
  await page.goto("/changelog");
  await listed;
  const bell = page.getByRole("button", { name: /Сповіщення/ }).locator("visible=true").first();
  await expect(bell).toContainText("1");

  // Nothing was shown, so nothing may be marked.
  fails = true;
  const failed = page.waitForResponse("**/api/notifications");
  await bell.click();
  await failed;
  await page.waitForTimeout(500);
  expect(marked).toEqual([]);
  await bell.click();

  fails = false;
  items.push("n2");
  await bell.click();
  await expect.poll(() => marked).toEqual([{ ids: ["n1", "n2"] }]);
});
