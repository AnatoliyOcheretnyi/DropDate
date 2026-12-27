import { expect, test, type Page } from "@playwright/test";

const card = (tmdbId: number, title: string, extra: Record<string, unknown> = {}) => ({
  tmdbId,
  title,
  posterUrl: "https://image.tmdb.org/t/p/w500/stub.jpg",
  seasonNumber: 2,
  episodeNumber: 8,
  watchedCount: 7,
  episodeCount: 10,
  availability: "aired",
  ...extra,
});

const LONG =
  "Надзвичайно довга назва вигаданого серіалу про пригоди доглядача маяка та його кота";

const mixed = [
  card(1, "Тиха гавань"),
  card(2, "Північний вітер", { rewatch: true }),
  card(3, "Останній трамвай", { availability: "upcoming", airDate: "2999-12-25" }),
  card(4, LONG, { availability: "upcoming" }),
  card(5, "Сад каміння", { availability: "unknown" }),
  card(6, "Без постера", { posterUrl: "", episodeCount: 0, watchedCount: 3 }),
  card(7, "Довгий сезон", { seasonNumber: 12, episodeNumber: 124, watchedCount: 123, episodeCount: 130 }),
  card(8, "Друге коло", { seasonNumber: 12, episodeNumber: 124, rewatch: true }),
  card(9, "Зимовий сад", { finished: true, availability: undefined, episodeNumber: 10, watchedCount: 10 }),
];

async function openHome(page: Page, items: unknown[]) {
  await page.route(/image\.tmdb\.org/, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="281"/>',
    }),
  );
  await page.route("**/api/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    let json: unknown = { items: [], movies: [], results: [], series: [], anime: [] };
    if (pathname === "/api/auth/refresh")
      json = {
        accessToken: "cards-test",
        user: { id: "cards-test", username: "viewer", email: "viewer@example.com" },
      };
    else if (pathname === "/api/episodes/continue") json = { items };
    else if (pathname === "/api/episodes") {
      // Every mark fails, to measure the card with its error.
      await route.fulfill({ status: 500, json: {} });
      return;
    } else if (pathname === "/api/taste/onboarding")
      json = { completed: true, stage: "completed" };
    await route.fulfill({ json });
  });
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { status: "ok" } }),
  );
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".continue-watching__item")).toHaveCount(items.length);
}

/** Height of every card and the offset of each of its blocks from the card top. */
function measure(page: Page) {
  return page.locator(".continue-watching__item").evaluateAll((cards) =>
    cards.map((element) => {
      const box = element.getBoundingClientRect();
      const blocks = ["still", "title", "meta", "progress", "footer"].map((name) => {
        const block = element.querySelector(`.continue-watching__${name}`)!.getBoundingClientRect();
        return [block.top - box.top, block.height];
      });
      return { width: box.width, numbers: [box.height, ...blocks.flat()] };
    }),
  );
}

function expectSameShape(cards: Awaited<ReturnType<typeof measure>>) {
  for (const { numbers } of cards) {
    numbers.forEach((value, i) => expect(Math.abs(value - cards[0].numbers[i])).toBeLessThanOrEqual(1));
  }
}

for (const width of [1440, 390]) {
  test(`continue watching cards share one shape at ${width}px`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    await openHome(page, mixed);
    expectSameShape(await measure(page));

    // The strip text is never clipped, and the check button is a full touch target.
    for (const strip of await page.locator(".continue-watching__next").all()) {
      const [clippedX, clippedY] = await strip.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const text = el.firstElementChild!.getBoundingClientRect();
        return [text.left - box.left < 0 || box.right - text.right < 0, text.top - box.top < 0 || box.bottom - text.bottom < 0];
      });
      expect([clippedX, clippedY]).toEqual([false, false]);
    }
    for (const button of await page.locator(".continue-watching__mark").all()) {
      const box = (await button.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }

    await page.getByRole("button", { name: /^Позначити переглянутою: Тиха гавань/ }).click();
    await expect(page.getByText("Не вдалося зберегти", { exact: true })).toBeVisible();
    expectSameShape(await measure(page));

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  });

  test(`a single continue watching card is not stretched at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openHome(page, [mixed[0]]);
    const [only] = await measure(page);
    expect(only.width).toBeLessThanOrEqual(248);
  });
}
