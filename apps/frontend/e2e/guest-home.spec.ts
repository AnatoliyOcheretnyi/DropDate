import { expect, test, type Page } from "@playwright/test";

const LONG =
  "Надзвичайно довга назва майбутньої прем’єри, яка не вміщується в один рядок";
const ANSWER = "Таємна відповідь";
const ACCOUNT = { id: "u1", email: "u1@example.com", username: "u1" };

const premiere = (id: number, releaseDate: string, extra = {}) => ({
  id,
  mediaType: "movie",
  title: `Фільм ${id}`,
  releaseDate,
  posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
  ...extra,
});

const PREMIERES = [
  premiere(1, "2027-01-12", { title: LONG }),
  premiere(2, "2027-01-14", { mediaType: "tv", season: 12, title: LONG }),
  premiere(3, "2027-01-21", { title: "Суперкаліфраджилістикекспіалідоціозність" }),
  premiere(4, "2027-02-10", { mediaType: "tv" }),
  premiere(5, "2027-02-19"),
  premiere(6, "2027-02-20"),
];

const poster = (id: number) => ({
  id,
  mediaType: "movie",
  title: `Постер ${id}`,
  year: "2020",
  posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
});

type Options = {
  premieres?: { status: number; body: unknown };
  signedIn?: boolean;
};

async function stub(page: Page, options: Options = {}) {
  const asked: URL[] = [];
  await page.clock.setFixedTime(new Date("2027-01-12T12:00:00Z"));
  await page.route(/image\.tmdb\.org/, (route) => {
    const n = Number(route.request().url().match(/(\d+)\.jpg/)?.[1] ?? 7);
    return route.fulfill({
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="480"><rect width="320" height="480" fill="hsl(${n * 47},40%,35%)"/></svg>`,
    });
  });
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    asked.push(url);
    const path = url.pathname;
    if (path === "/api/auth/refresh")
      return options.signedIn
        ? route.fulfill({ json: { user: ACCOUNT, accessToken: "token" } })
        : route.fulfill({ status: 401, json: {} });
    if (path === "/api/premieres") {
      const { status, body } = options.premieres ?? {
        status: 200,
        body: { items: PREMIERES },
      };
      return route.fulfill({ status, json: body });
    }
    if (path === "/api/discover") {
      const page_ = Number(url.searchParams.get("page"));
      const genre = url.searchParams.get("genres")!.length;
      return route.fulfill({
        json: {
          results: [poster(genre * 100 + page_), poster(genre * 100 + page_ + 50)],
          page: page_,
          hasMore: true,
        },
      });
    }
    if (path === "/api/games/questions")
      return route.fulfill({
        json: {
          items: [
            {
              answerId: 77,
              card: {
                tmdbId: 77,
                mediaType: "movie",
                title: ANSWER,
                year: "1999",
                releaseDate: "1999-03-31",
                genres: ["Драма"],
                backdropUrl: "https://image.tmdb.org/t/p/w1280/77.jpg",
              },
            },
          ],
          meta: { day: "2027-01-12" },
        },
      });
    if (path === "/api/popular" || path === "/api/home") {
      const movies = [1, 2, 3].map((n) => poster(900 + n));
      return route.fulfill({
        json:
          path === "/api/popular"
            ? { movies }
            : { popular: { movies }, upcoming: {}, topRated: {} },
      });
    }
    return route.fulfill({ json: { items: [] } });
  });
  return asked;
}

const watchErrors = (page: Page) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (/hydrat|Minified React error/i.test(message.text()))
      errors.push(message.text());
  });
  return errors;
};

const overflow = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );

const rows = (page: Page) => page.locator(".guest-home__row:visible");

for (const [width, height] of [
  [320, 700],
  [390, 844],
  [1280, 800],
] as const) {
  test(`a guest gets their own home page at ${width}px`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "sets its own width");
    await page.setViewportSize({ width, height });
    const errors = watchErrors(page);
    const asked = await stub(page);
    await page.goto("/");

    await expect(page.locator("h1")).toHaveText([
      "Знай, коли вийде. Знайди, що подивитись.",
    ]);
    await expect(rows(page)).toHaveCount(5);
    await expect(page.locator(".taste-picker__poster")).toHaveCount(12);
    await expect(page.getByAltText("Розмитий кадр дня")).toBeVisible();
    await expect(page.locator(".top-ten__item")).toHaveCount(3);
    await expect(page.locator(".guest-home h2, .top-ten h2")).toHaveText([
      "Обери три улюблені",
      "Що подивитись сьогодні",
      "Кадр дня",
      "Що дає акаунт",
      "Популярне зараз",
    ]);
    // None of the account's long rails.
    await expect(
      page.locator(
        ".home-hero, .calendar-home, .discovery, .taste-chips, .new-releases__row",
      ),
    ).toHaveCount(0);
    expect(await page.content()).not.toContain(ANSWER);
    const query = asked.find((url) => url.pathname === "/api/premieres")!;
    expect(query.searchParams.get("from")).toBe("2027-01-12");
    expect(query.searchParams.get("to")).toBe("2027-02-25");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    const controls = page.locator(
      ".guest-home a, .guest-home button, .guest-home input",
    );
    for (const control of await controls.all()) {
      if (!(await control.isVisible())) continue;
      const box = (await control.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(43.9);
    }
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await page.screenshot({
      path: testInfo.outputPath(`first-screen-${width}.png`),
    });
    await page.screenshot({
      path: testInfo.outputPath(`guest-home-${width}.png`),
      fullPage: true,
    });

    // Every button of the first screen is in sight, with nothing over it.
    if (width === 390) {
      const first = page.locator(
        ".guest-home__first a:visible, .guest-home__first button:visible",
      );
      await expect(first).toHaveCount(11);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const covered = await first.evaluateAll((elements) =>
        elements
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return [box.top + 2, box.top + box.height / 2, box.bottom - 2].some(
              (y) =>
                !element.contains(
                  document.elementFromPoint(box.left + box.width / 2, y),
                ),
            );
          })
          .map((element) => element.textContent),
      );
      expect(covered).toEqual([]);
    }

    const remind = page.getByRole("button", { name: `Нагадати: ${LONG}` }).first();
    await remind.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Хочу подивитись" }).click();
    await dialog.getByRole("button", { name: "Готово" }).click({ timeout: 5000 });
    await expect(dialog).toHaveCount(0);
    await expect(rows(page).first().locator(".calendar-remind")).toHaveText(
      "Списки · 1",
    );
    await expect(rows(page).first().locator(".calendar-remind")).toBeFocused();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

test("the mood and the description are passed on", async ({ page }) => {
  await stub(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Полоскотати нерви" }).click();
  await expect(page).toHaveURL(/\/mood\?mood=scary$/);

  await page.goto("/");
  await page.getByLabel("Або опиши своїми словами").fill("затишний детектив");
  await page.getByRole("button", { name: "Підібрати" }).click();
  await expect(page).toHaveURL(/\/vibe\?q=/);
  expect(new URL(page.url()).searchParams.get("q")).toBe("затишний детектив");
  await expect(page.locator(".vibe input").first()).toHaveValue(
    "затишний детектив",
  );
});

for (const [name, premieres, text] of [
  ["fail", { status: 500, body: {} }, "Не вдалося завантажити прем’єри."],
  ["are empty", { status: 200, body: { items: [] } }, "Найближчими тижнями прем’єр не знайдено."],
  ["are unknown to the server", { status: 404, body: {} }, "Список прем’єр поки недоступний."],
] as const) {
  test(`the rest of the page works when premieres ${name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 700 });
    const errors = watchErrors(page);
    await stub(page, { premieres });
    await page.goto("/");
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.locator(".taste-picker__poster")).toHaveCount(12);
    await expect(page.getByRole("link", { name: "Весь календар" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("premieres-state.png") });
    await page.getByRole("button", { name: "Створити акаунт" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

test("an account never sees the guest page while its session is restored", async ({
  page,
}, testInfo) => {
  await stub(page, { signedIn: true });
  let answer = () => {};
  const gate = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/auth/refresh", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto("/");
  await expect(page.getByText("Завантажуємо головну…")).toBeVisible();
  await expect(page.locator(".guest-home, .home-hero")).toHaveCount(0);
  // The page below the loading state is out of sight, so nothing seen moves.
  await expect(page.locator(".site-footer")).not.toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("restoring.png") });
  answer();
  await expect(page.locator(".calendar-home")).toBeAttached();
  await expect(page.locator(".guest-home")).toHaveCount(0);
});

for (const width of [320, 390, 1280]) {
  test(`nothing moves when the premieres arrive, ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "sets its own width");
    await page.setViewportSize({ width, height: 844 });
    const items = [1, 2, 3, 4, 5].map((n) => premiere(n, `2027-01-1${n + 1}`));
    await stub(page, { premieres: { status: 200, body: { items } } });
    let answer = () => {};
    const gate = new Promise<void>((resolve) => (answer = resolve));
    await page.route(/\/api\/premieres/, async (route) => {
      await gate;
      await route.fallback();
    });
    await page.goto("/");
    const link = page.getByRole("link", { name: "Весь календар" });
    await expect(page.getByText("Завантажуємо прем’єри…")).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    const before = (await link.boundingBox())!.y;
    answer();
    await expect(rows(page)).toHaveCount(5);
    expect(Math.abs((await link.boundingBox())!.y - before)).toBeLessThanOrEqual(4);
  });
}

test("a frame that does not load leaves its text and link", async ({ page }) => {
  await stub(page);
  await page.route(/77\.jpg/, (route) => route.fulfill({ status: 500 }));
  const refused = page.waitForResponse(/77\.jpg/);
  await page.goto("/");
  const play = page.getByRole("link", { name: "Грати в «Кадр дня»" });
  await play.scrollIntoViewIfNeeded();
  // Before the answer there is no frame either.
  expect((await refused).status()).toBe(500);
  await expect(page.locator(".guest-home__frame")).toHaveCount(0);
  await expect(play).toBeVisible();
});
