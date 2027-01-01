import { expect, test } from "@playwright/test";

const TOKEN = `v1.00000000-0000-0000-0000-000000000001.1900000000.${"a".repeat(43)}`;

// Only a production build shows what the router does with the address.
test("the reset link loses its token from the address and sends it once", async ({ page }) => {
  const leaks: string[] = [];
  const bodies: unknown[] = [];
  page.on("request", (request) => {
    const body = request.url().endsWith("/api/auth/password/reset")
      ? ""
      : (request.postData() ?? "");
    if ([request.url(), request.headers().referer, body].join(" ").includes("v1.0000")) {
      leaks.push(request.url());
    }
  });
  page.on("console", (message) => {
    if (message.text().includes("v1.0000")) leaks.push("console");
  });
  await page.route("**/api/**", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/auth/refresh", (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.route("**/api/auth/password/reset", (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, json: { status: "reset" } });
  });

  await page.goto("/");
  await page.goto(`/auth/reset#token=${TOKEN}`);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\/auth\/reset$/);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  // Any router update rewrites the address from the router's own copy of it.
  await page.evaluate(() =>
    (window as unknown as { next: { router: { refresh(): void } } }).next.router.refresh(),
  );
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/auth\/reset$/);

  // A link pasted into the same tab changes only the fragment.
  await page.evaluate((token) => {
    window.location.hash = `token=${token}`;
  }, TOKEN);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\/auth\/reset$/);

  const card = await page.locator(".reset-card").boundingBox();
  const width = page.viewportSize()!.width;
  expect(card!.x).toBeGreaterThanOrEqual(0);
  expect(card!.x + card!.width).toBeLessThanOrEqual(width);

  await page.getByLabel("Новий пароль", { exact: true }).fill("Secret1!");
  await page.getByLabel("Повторіть пароль").fill("Secret1!");
  await page.getByRole("button", { name: "Зберегти пароль" }).click();
  await expect(page.getByRole("heading", { name: "Пароль змінено" })).toBeVisible();
  await expect(page).toHaveURL(/\/auth\/reset$/);

  await page.getByRole("main").getByRole("button", { name: "Увійти" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(/\/auth\/reset$/);
  await page.getByRole("button", { name: "Не пам’ятаєш пароль?" }).click();
  await expect(page.getByRole("button", { name: "Надіслати лист" })).toBeVisible();
  await page.keyboard.press("Escape");

  // The pasted link added one entry; neither holds the token.
  await page.goBack();
  await expect(page).toHaveURL(/\/auth\/reset$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  expect(bodies).toEqual([{ token: TOKEN, password: "Secret1!" }]);
  expect(leaks).toEqual([]);
});
