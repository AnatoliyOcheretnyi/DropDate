import { expect, test } from "@playwright/test";

const heading = "DropDate — дати виходу фільмів і серіалів";

test.describe("home HTML", () => {
  test.use({ javaScriptEnabled: false });

  test("serves the heading and website metadata before hydration", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("h1")).toHaveText([heading]);
    // What a reader without the script gets: the site's own description.
    await expect(page.getByRole("main")).toContainText(
      "DropDate показує дати виходу фільмів і серіалів.",
    );
    await expect(page).toHaveTitle(heading);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content", /DropDate.*дати виходу фільмів і серіалів/,
    );
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute("content", "DropDate");
    const script = page.locator('script[type="application/ld+json"]');
    await expect(script).toHaveCount(1);
    const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
    expect(JSON.parse(await script.innerText())).toEqual({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "DropDate",
      url: new URL("/", canonical ?? "").href,
      description: await page.locator('meta[name="description"]').getAttribute("content"),
    });
  });
});

for (const view of ["saved", "saved&view=other", "other&view=saved", ""]) {
  test(`home handles view=${view}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (/hydration|hydrating|Minified React error/i.test(message.text())) {
        errors.push(message.text());
      }
    });
    await page.goto(`/?view=${view}`);
    if (view.startsWith("saved")) {
      await expect(page).toHaveURL(/\/saved$/);
    } else {
      await expect(page.locator(".page--home")).toBeVisible();
      await expect(page).toHaveURL(/\/?\?view=/);
    }
    expect(errors).toEqual([]);
  });
}

test("home hydrates cleanly when the cached HTML is from an earlier day", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (/hydration|hydrating|Minified React error/i.test(message.text())) {
      errors.push(message.text());
    }
  });
  // The dated week is on the account's page; a guest's rows wait for the session.
  await page.route("**/api/auth/refresh", (route) =>
    route.fulfill({
      json: {
        accessToken: "t",
        user: { id: "u1", email: "viewer@example.com", username: "viewer" },
      },
    }),
  );
  // The session is asked for only once the server answers that it is awake.
  await page.route("**/api/health", (route) => route.fulfill({ json: {} }));
  const visit = new Date();
  visit.setDate(visit.getDate() + 3);
  await page.clock.setFixedTime(visit);
  await page.goto("/");
  await expect(page.locator(".calendar-home__date").first()).toHaveText(
    new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long" }).format(visit),
  );
  expect(errors).toEqual([]);
});
