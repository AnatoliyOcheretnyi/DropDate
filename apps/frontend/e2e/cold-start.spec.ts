import { expect, test, type Page } from "@playwright/test";

/** A backend that sleeps until wake() is called. */
async function sleepingBackend(page: Page) {
  const state = { asleep: false, logins: 0, password: "" };
  await page.route(/\/api\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (state.asleep) {
      await route.fulfill({ status: 503, json: { message: "asleep" } });
    } else if (path === "/api/auth/refresh") {
      await route.fulfill({ status: 401, json: {} });
    } else if (path === "/api/auth/login") {
      state.logins++;
      state.password = route.request().postDataJSON().password;
      await route.fulfill({
        json: {
          accessToken: "token",
          user: { id: "u1", email: "viewer@example.com", username: "viewer" },
        },
      });
    } else if (path === "/api/home") {
      const item = {
        id: 1,
        mediaType: "movie",
        title: "Прокинутий фільм",
        year: "2024",
      };
      await route.fulfill({
        json: {
          upcoming: { movies: [item] },
          popular: { movies: [item] },
          topRated: { movies: [item] },
        },
      });
    } else {
      await route.fulfill({
        json: { items: [], results: [], movies: [], series: [], status: "ok" },
      });
    }
  });
  return state;
}

test("a login sent to a sleeping server keeps the dialog and runs once", async ({
  page,
}, testInfo) => {
  const server = await sleepingBackend(page);
  // The page has been quiet long enough for the server to fall asleep.
  await page.clock.install();
  await page.goto("/changelog");
  await page
    .getByRole("button", { name: "Увійти" })
    .locator("visible=true")
    .first()
    .click();
  const card = page.locator(".auth-card");
  await card.locator('input[type="email"]').fill("viewer@example.com");
  await card.locator('input[type="password"]').fill("test-password-1");
  await page.evaluate(() =>
    window.scrollTo({ top: 200, behavior: "instant" }),
  );
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);

  server.asleep = true;
  await page.clock.fastForward("11:00");
  const submit = card.locator(".auth-submit");
  const box = (await submit.boundingBox())!;
  const close = (await card.locator(".auth-close").boundingBox())!;
  await submit.click();
  await page.clock.runFor(5000);

  const overlay = page.locator(".coldstart");
  await expect(overlay).toBeVisible();
  expect(
    await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest(".coldstart"),
      [box.x + box.width / 2, box.y + box.height / 2],
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("overlay.png"),
    animations: "disabled",
  });

  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await page.mouse.click(close.x + close.width / 2, close.y + close.height / 2);
  await expect(card).toBeVisible();
  expect(server.logins).toBe(0);

  await overlay.getByRole("button", { name: /Зіграти/ }).click();
  await overlay.getByRole("button", { name: "Без поспіху" }).click();
  await overlay.getByRole("button", { name: "Крок" }).click();
  server.asleep = false;
  await page.clock.runFor(10_000);
  await expect.poll(() => server.logins).toBe(1);
  await expect(overlay.getByRole("button", { name: "Перейти на сайт" })).toBeVisible();
  await overlay.getByRole("button", { name: "Перейти на сайт" }).click();
  await expect(overlay).toHaveCount(0);
  expect(server.logins).toBe(1);
  expect(server.password).toBe("test-password-1");
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

test("home with empty server-rendered sections fills in after the wake", async ({
  page,
}) => {
  const server = await sleepingBackend(page);
  server.asleep = true;
  await page.goto("/");
  await expect(page.locator(".coldstart")).toBeVisible();
  await expect(page.getByText("Прокинутий фільм")).toHaveCount(0);
  const overlay = page.locator(".coldstart");
  await overlay.getByRole("button", { name: /Зіграти/ }).click();
  await overlay.getByRole("button", { name: "Без поспіху" }).click();
  server.asleep = false;
  await expect(overlay.getByRole("button", { name: "Перейти на сайт" })).toBeVisible({timeout:15000});
  await expect(page.getByText("Прокинутий фільм").first()).toBeAttached();
  await overlay.getByRole("button", { name: "Перейти на сайт" }).click();
  await expect(overlay).toHaveCount(0);
  await expect(page.getByText("Прокинутий фільм").first()).toBeAttached();
});
