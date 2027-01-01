import { expect, test, type Locator, type Page } from "@playwright/test";

const USER = { id: "u1", email: "guest@example.test" };

let posted: Record<string, unknown>[];

const saved = (body: Record<string, unknown>) => ({
  ...body,
  id: `tmdb:${body.tmdbId}:${body.mediaType}`,
  listTypes: [body.listType],
});

test.beforeEach(async ({ page }) => {
  posted = [];
  let signedIn = false;
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const session = { accessToken: "test-token", user: USER };
    if (path === "/api/auth/refresh")
      return signedIn
        ? route.fulfill({ json: session })
        : route.fulfill({ status: 401, json: {} });
    if (path === "/api/auth/login") {
      signedIn = true;
      return route.fulfill({ json: session });
    }
    if (path === "/api/auth/register")
      return route.fulfill({
        status: 202,
        json: { status: "verification_required" },
      });
    if (path === "/api/auth/verify")
      return route.fulfill({ json: { status: "verified" } });
    if (path === "/api/saved") {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as Record<string, unknown>;
        posted.push(body);
        return route.fulfill({ json: { item: saved(body) } });
      }
      return route.fulfill({ json: { items: posted.map(saved) } });
    }
    return route.fulfill({ json: {} });
  });
});

/** A guest who saved one film in this browser. */
async function saveAsGuest(page: Page) {
  await page.goto("/privacy");
  await page.evaluate(() =>
    localStorage.setItem(
      "dropdate:guest-saves:v1",
      JSON.stringify({
        v: 1,
        items: [
          {
            tmdbId: 7,
            mediaType: "movie",
            title: "Майбутній фільм",
            status: "released",
            nextRelease: "",
            listTypes: ["watchlist"],
            datesCheckedAt: Date.now(),
            at: Date.now(),
          },
        ],
      }),
    ),
  );
  await page.reload();
}

const tab = (dialog: Locator) =>
  dialog.locator('.auth-tabs [aria-pressed="true"]');

/** No sideways scroll, and nothing to press is under 44 px. */
async function fitsThePhone(page: Page, dialog: Locator) {
  // The card scales up as it opens.
  await page.waitForTimeout(400);
  expect(
    await dialog
      .locator(".auth-panel")
      .evaluate((panel) => panel.scrollWidth - panel.clientWidth),
  ).toBeLessThanOrEqual(0);
  const small = await dialog.locator("button, a, input").evaluateAll((all) =>
    (all as HTMLElement[])
      .filter((el) => el.offsetWidth < 44 || el.offsetHeight < 44)
      .map(
        (el) =>
          `${el.textContent || el.getAttribute("name")} ${el.offsetWidth}x${el.offsetHeight}`,
      ),
  );
  expect(small).toEqual([]);
}

test("the header asks to sign in, a call to save asks for an account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await saveAsGuest(page);
  await page.goto("/bridge");
  const dialog = page.getByRole("dialog");

  await page.locator("header").getByRole("button", { name: "Увійти" }).click();
  await expect(tab(dialog)).toHaveText("Вхід");
  await expect(dialog.locator('input[name="password"]')).toHaveAttribute(
    "autocomplete",
    "current-password",
  );
  await page.keyboard.press("Escape");

  await page
    .locator(".saved-sync-notice")
    .getByRole("button", { name: "Створити акаунт" })
    .click();
  await expect(tab(dialog)).toHaveText("Створити акаунт");
  await expect(dialog.locator("#auth-title")).toHaveText("Збережи 1 фільм");
  await expect(dialog.locator('input[name="password"]')).toHaveAttribute(
    "autocomplete",
    "new-password",
  );
  await expect(dialog.locator('input[name="email"]')).toHaveAttribute(
    "autocomplete",
    "email",
  );
  await expect(
    dialog.getByRole("link", { name: "Умови користування" }),
  ).toHaveAttribute("href", "/terms");
  await expect(
    dialog.getByRole("link", { name: "Політика конфіденційності" }),
  ).toHaveAttribute("href", "/privacy");
  await fitsThePhone(page, dialog);
});

test("the sign-up window fits a 320px phone under its longest heading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/bridge");
  await page
    .locator(".guest-state")
    .getByRole("button", { name: "Створити акаунт" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(tab(dialog)).toHaveText("Створити акаунт");
  await fitsThePhone(page, dialog);
});

test("a guest signs up, confirms the address and finds the saved film", async ({
  page,
}) => {
  await saveAsGuest(page);
  const dialog = page.getByRole("dialog");
  await page
    .locator(".saved-sync-notice")
    .getByRole("button", { name: "Створити акаунт" })
    .click();
  await dialog.locator('input[name="email"]').fill("Guest@Example.test ");
  await dialog.locator('input[name="password"]').fill("Abcdef1!");
  await expect(dialog.locator(".auth-helper li.met")).toHaveCount(5);
  await dialog.locator('form button[type="submit"]').click();
  await expect(dialog.locator(".auth-verify")).toContainText(
    "guest@example.test",
  );
  await expect(
    dialog.getByRole("button", { name: "Надіслати ще раз" }),
  ).toBeVisible();
  expect(posted).toHaveLength(0);

  // The link from the letter.
  await page.goto("/auth/verify?token=test");
  await expect(dialog.getByRole("status")).toContainText("Email підтверджено");
  await expect(tab(dialog)).toHaveText("Вхід");
  await dialog.locator('input[name="email"]').fill("guest@example.test");
  await dialog.locator('input[name="password"]').fill("Abcdef1!");
  await dialog.locator('form button[type="submit"]').click();

  await page.waitForURL("**/saved");
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({ tmdbId: 7, listType: "watchlist" });
  await expect(page.locator("main").getByText("Майбутній фільм").first()).toBeVisible();
});
