import { expect, test } from "@playwright/test";
import { changelogEntries } from "../src/features/changelog/data/releases";

test("the old picker permanently redirects to mood", async ({ request }) => {
  const response = await request.get("/match", { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(new URL(response.headers().location, response.url()).pathname).toBe("/mood");
});

const moodQuestion = {
  id: "feeling",
  title: "Який у тебе зараз настрій?",
  type: "single",
  options: [
    { id: "light", label: "Легкий і добрий" },
    { id: "tense", label: "Напружений трилер" },
  ],
};

for (const width of [360, 390]) {
  test(`mood fits the phone at ${width}px`, async ({ page }) => {
    const meta = { depth: "quick", version: 1 };
    await page.route("**/api/mood/questions**", (route) =>
      route.fulfill({ json: { items: [moodQuestion], meta } })
    );
    await page.route("**/api/health", (route) =>
      route.fulfill({ json: { status: "ok" } }),
    );
    await page.route("**/api/mood/next", (route) => {
      const answered = Object.keys(route.request().postDataJSON().answers).length;
      return route.fulfill({
        json: answered
          ? { done: true, answered, meta }
          : { question: moodQuestion, done: false, answered, meta },
      });
    });
    await page.route("**/api/mood/picks", (route) =>
      route.fulfill({
        json: {
          items: [1, 2].map((tmdbId) => ({
            tmdbId, mediaType: "movie", title: `Фільм ${tmdbId}`, year: "2020", reason: "під настрій",
          })),
          meta: { count: 2, relaxed: [], generatedAt: "" },
        },
      })
    );
    const expectNoOverflow = async () => {
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const overflow = await page.locator(".page--mood *").evaluateAll((elements) =>
        elements
          .filter((element) => element.getBoundingClientRect().right > window.innerWidth)
          .map((element) => element.getAttribute("class") || element.tagName)
      );
      expect(overflow).toEqual([]);
    };

    await page.setViewportSize({ width, height: 800 });
    await page.goto("/mood");
    const cards = page.locator(".mood-depth-card");
    await expect(cards).toHaveCount(2);
    await expectNoOverflow();
    const [first, second] = await cards.evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().toJSON())
    );
    expect(second.top).toBeGreaterThanOrEqual(first.bottom);

    await cards.first().click();
    await expect(page.locator(".mood-option")).toHaveCount(2);
    await expectNoOverflow();
    await page.locator(".mood-option").first().click();
    await expect(page.locator(".mood-card-feedback")).toHaveCount(2);
    await expectNoOverflow();
    const outsideCard = await page.locator(".mood-card").evaluateAll((elements) =>
      elements.flatMap((card) =>
        [...card.querySelectorAll("button")]
          .filter((button) => button.getBoundingClientRect().right > card.getBoundingClientRect().right)
          .map((button) => button.className)
      )
    );
    expect(outsideCard).toEqual([]);
  });
}

test("home renders the primary experience", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/DropDate/);
  await expect(page.locator("main")).toBeVisible();
});

test("changelog exposes the current web release", async ({ page }) => {
  await page.goto("/changelog");
  await expect(page.locator(".changelog-card__version").first()).toHaveText(
    changelogEntries[0].version,
  );
});

test("unknown routes have a useful recovery link", async ({ page }) => {
  await page.goto("/definitely-not-a-dropdate-page");
  await expect(page.getByRole("link", { name: "На головну" })).toBeVisible();
});

test("pages ship baseline security headers", async ({ request }) => {
  const response = await request.get("/");
  expect(response.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response.headers()["x-frame-options"]).toBe("DENY");
});
