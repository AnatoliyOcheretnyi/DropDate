import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 401, json: { error: "unauthorized" } }),
  );
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { status: "ok" } }),
  );
});

test("the phone navigation is pinned to the bottom and search opens in place", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone layout only");
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/calendar", "/games/battle", "/privacy"]) {
    await page.goto(path);
    const nav = page.getByRole("navigation", { name: "Мобільна навігація" });
    await expect(nav.getByRole("link")).toHaveCount(5);
    // A filtered parent would drag the fixed bar up to the header.
    const box = (await nav.boundingBox())!;
    expect(box.y + box.height).toBeGreaterThan(600);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
    expect(
      await page.evaluate(() => window.innerWidth),
    ).toBe(320);

    // The end of the page scrolls clear of the bar. Polled: the page may still
    // be growing, and a scroll may be animated.
    const top = (await nav.boundingBox())!.y;
    await expect
      .poll(async () => {
        await page.evaluate(() =>
          window.scrollTo({
            top: document.documentElement.scrollHeight,
            behavior: "instant",
          }),
        );
        const footer = (await page.locator(".footer-bottom").boundingBox())!;
        return footer.y + footer.height;
      })
      .toBeLessThanOrEqual(top);

    await page.getByRole("button", { name: "Пошук", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }
});

test("no page outgrows a 320 px phone or loses the navigation", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone layout only");
  await page.setViewportSize({ width: 320, height: 640 });
  const titles = [1, 2, 3].map((id) => ({
    id,
    tmdbId: id,
    mediaType: "movie",
    title: "Володар перснів: Повернення короля",
    year: "2003",
  }));
  await page.route("**/api/search**", (route) =>
    route.fulfill({
      json: { results: titles, page: 1, totalPages: 1, totalResults: 3 },
    }),
  );
  await page.route("**/api/social/public-list**", (route) =>
    route.fulfill({
      json: {
        list: { Name: "Найкращефентезівсіхчасівдлядовгихвечорів" },
        items: titles.map((item) => ({
          ID: String(item.id),
          TMDBID: item.id,
          MediaType: "movie",
          Title: item.title,
          PosterURL: "",
        })),
      },
    }),
  );
  // Never answers, so the title page keeps its placeholders.
  await page.route("**/api/details**", () => {});
  for (const path of [
    "/search?query=tank",
    "/title/movie/1",
    "/shared/abc",
    "/nope",
    "/auth/reset",
    "/auth/verify",
    "/calendar",
  ]) {
    await page.goto(path);
    const nav = page.getByRole("navigation", { name: "Мобільна навігація" });
    await expect(nav.getByRole("link")).toHaveCount(5);
    await expect(
      page.getByRole("button", { name: "Пошук", exact: true }),
    ).toBeVisible();
    await page.waitForTimeout(1000);
    // A wider page makes a phone zoom out, which grows innerWidth.
    expect(await page.evaluate(() => window.innerWidth), path).toBe(320);
    if (process.env.SHOTS) {
      await page.screenshot({
        path: `${process.env.SHOTS}/narrow-fix${path.split("?")[0].replaceAll("/", "-")}.png`,
      });
    }
  }
});

test("the navigation leaves every answer of a game round in reach", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone layout only");
  const card = (id: number) => ({
    tmdbId: id,
    mediaType: "movie",
    title: `Володар перснів: Повернення короля ${id}`,
    year: String(2000 + id),
    releaseDate: `${2000 + id}-01-01`,
    posterUrl: "/poster.jpg",
  });
  await page.route("**/api/games/questions**", (route) =>
    route.fulfill({
      json: {
        items: [1, 2, 3].map((id) => ({
          id: String(id),
          mode: "poster",
          prompt: "Що це за фільм?",
          card: card(1),
          options: [1, 2, 3, 4].map(card),
          answerId: 1,
          items: [1, 2, 3, 4, 5].map(card),
        })),
      },
    }),
  );
  const navTop = async () =>
    (await page
      .getByRole("navigation", { name: "Мобільна навігація" })
      .boundingBox())!.y;

  // Twelve seconds a round: nobody should have to scroll for an answer.
  for (const size of [
    { width: 375, height: 667 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(size);
    await page.goto("/games/blitz?tempo=timed");
    const options = page.locator(".blitz__option");
    await expect(options).toHaveCount(4, { timeout: 10_000 });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    for (const option of await options.all()) {
      const box = (await option.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.y + box.height).toBeLessThanOrEqual(await navTop());
    }
  }

  // A longer round scrolls, and its last button stops above the bar.
  await page.goto("/games/timeline");
  const check = page.getByRole("button", { name: "Перевірити" });
  await expect(check).toBeVisible();
  await check.evaluate((button) =>
    button.scrollIntoView({ block: "end", behavior: "instant" }),
  );
  const box = (await check.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(await navTop());
});

test("the profile link focuses the inline taste step and lets you postpone it", async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
  await page.route("**/api/auth/refresh", (route) =>
    route.fulfill({
      json: {
        accessToken: "t",
        user: { id: "u1", email: "viewer@example.com", username: "viewer" },
      },
    }),
  );
  await page.route("**/api/taste/onboarding", (route) =>
    route.fulfill({
      json: {
        stage: "genre",
        completed: false,
        genreComparisons: 2,
        countryComparisons: 0,
        titleFeedbackCount: 0,
        targetComparisons: 8,
        targetTitleFeedback: 0,
      },
    }),
  );
  await page.route("**/api/taste/next**", (route) =>
    route.fulfill({
      json: { kind: "genre", left: "action", right: "comedy", round: 1 },
    }),
  );
  await page.route(/\/api\/taste\?kind=/, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  // Rails that arrive late must not push the survey away.
  await page.route(/\/api\/(home|episodes|popular|new-releases)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({ json: {} });
  });
  await page.goto("/profile?tab=taste");
  const lastRail = page.waitForResponse("**/api/new-releases");
  await page.getByRole("button", { name: "Обрати жанри" }).click();
  await expect(page).toHaveURL(/\?taste=1$/);
  const survey = page.locator(".taste-onboarding-shell");
  const heading = survey.locator("h2");
  await expect(heading).toBeFocused();
  await lastRail;
  await page.waitForTimeout(500);
  await expect(heading).toBeInViewport();
  await expect(survey).not.toHaveClass(/taste-onboarding-shell--overlay/);
  const later = survey.locator(".taste-onboarding__later");
  if (!isMobile) return;
  const nav = page.getByRole("navigation", { name: "Мобільна навігація" });
  await expect
    .poll(async () => {
      await later.evaluate((button) => button.scrollIntoView({ block: "center" }));
      const button = (await later.boundingBox())!;
      return button.y + button.height - (await nav.boundingBox())!.y;
    })
    .toBeLessThanOrEqual(0);
  await later.click();
  await expect(survey).toHaveCount(0);
});
