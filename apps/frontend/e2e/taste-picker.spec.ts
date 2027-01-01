import { expect, test, type Page } from "@playwright/test";

const LONG =
  "Надзвичайно довга назва фільму, яка ніяк не вміщується в один рядок";

const GENRES = [
  "action",
  "comedy",
  "drama",
  "scifi",
  "horror",
  "thriller",
  "romance",
  "adventure",
  "animation",
  "fantasy",
  "crime",
  "docs",
];

const poster = (id: number) => ({
  id,
  mediaType: "movie",
  title: id % 20 === 11 ? LONG : `Фільм ${id}`,
  year: String(1980 + (id % 40)),
  posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
});

async function stub(page: Page) {
  const account = { signedIn: false, posts: [] as [number, string][] };
  // Posters are asked from TMDB itself, which a test does not reach.
  await page.route(/image\.tmdb\.org/, (route) => {
    const name = route.request().url().match(/(\d+)\.jpg/)?.[1] ?? 0;
    const hue = (Number(name) * 47) % 360;
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="hsl(${hue},40%,35%)"/></svg>`,
    });
  });
  await page.route(/\/api\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/auth/refresh")
      return account.signedIn
        ? route.fulfill({
            json: {
              user: {
                id: "u1",
                email: "u1@example.com",
                username: "u1",
                isSuperuser: false,
              },
              accessToken: "token",
            },
          })
        : route.fulfill({ status: 401, json: {} });
    if (path === "/api/discover") {
      const genre = GENRES.indexOf(url.searchParams.get("genres")!);
      const base = (genre + 1) * 100 + Number(url.searchParams.get("page")) * 10;
      return route.fulfill({
        json: {
          results: [poster(base + 1), poster(base + 2)],
          page: Number(url.searchParams.get("page")),
          hasMore: true,
        },
      });
    }
    if (path === "/api/recommendations/similar") {
      const id = Number(url.searchParams.get("tmdbId"));
      return route.fulfill({
        json: {
          items: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => poster(id * 10 + n)),
        },
      });
    }
    if (path === "/api/saved" && request.method() === "POST") {
      const body = request.postDataJSON() as {
        tmdbId: number;
        listType: string;
      };
      account.posts.push([body.tmdbId, body.listType]);
    }
    if (path === "/api/saved")
      return route.fulfill({ json: { items: [] } });
    return route.fulfill({ json: {} });
  });
  return account;
}

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

async function bigEnough(page: Page) {
  for (const button of await page.locator(".taste-picker button").all()) {
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(43.9);
    expect(box.width).toBeGreaterThanOrEqual(43.9);
  }
}

for (const width of [320, 1280]) {
  test(`a guest picks, gets advice and keeps the choice, ${width}px`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "sets its own width");
    await page.setViewportSize({ width, height: 800 });
    const account = await stub(page);
    const shot = async (name: string) => {
      // Lazy posters load before the picture of the whole page is taken.
      await expect
        .poll(() =>
          page.evaluate(() =>
            Array.from(document.querySelectorAll<HTMLImageElement>(".taste-picker img"))
              .filter((image) => {
                image.loading = "eager";
                return !image.complete || !image.naturalWidth;
              })
              .map((image) => image.currentSrc),
          ),
        )
        .toEqual([]);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: testInfo.outputPath(`${name}-${width}.png`),
        fullPage: true,
      });
    };

    await page.goto("/mood");
    const picker = page.locator(".taste-picker");
    const posters = picker.locator("button[aria-pressed]");
    await expect(posters).toHaveCount(12);
    await fits(page);
    await bigEnough(page);

    // By keyboard alone.
    await posters.nth(0).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(2);
    await expect(picker.getByText("2 із 3")).toBeVisible();
    await shot("picked");

    await picker
      .getByRole("button", { name: "Показати, що мені сподобається" })
      .click();
    const heading = picker.getByRole("heading", {
      name: "Тобі може сподобатись",
    });
    await expect(heading).toBeFocused();
    const cards = picker.locator(".mood-card");
    await expect(cards).toHaveCount(12);
    await expect(cards.first()).toContainText("Бо тобі подобається");
    await fits(page);
    await bigEnough(page);
    await shot("advice");

    // The lists of a card in the right-hand column open inside the screen.
    const column = width === 320 ? 1 : 3;
    await cards
      .nth(column)
      .getByRole("button", { name: "+ У список" })
      .click();
    const popover = page.locator(".list-popover__card");
    await expect(popover).toBeVisible();
    const box = (await popover.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await fits(page);
    await shot("lists");
    await page.keyboard.press("Escape");

    await page.reload();
    await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(2);

    account.signedIn = true;
    await page.reload();
    await expect
      .poll(() => account.posts.map(([, list]) => list))
      .toEqual(["liked", "liked"]);
    await expect(picker).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            JSON.parse(
              localStorage.getItem("dropdate:taste-picks:v1") ?? "null",
            )?.items,
        ),
      )
      .toEqual([]);
  });
}
