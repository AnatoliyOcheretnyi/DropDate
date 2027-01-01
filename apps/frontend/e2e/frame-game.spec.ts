import { expect, test, type Page, type Request } from "@playwright/test";

const LONG = "Доктор Стрейнджлав, або Як я перестав хвилюватися і полюбив атомну бомбу";
const ANSWER = "Амелі з Монмартру";

const FILMS = [
  { id: 7, title: ANSWER, mediaType: "movie", year: "2001" },
  { id: 8, title: LONG, mediaType: "movie", year: "1964" },
  { id: 9, title: "Амадей", mediaType: "movie", year: "1984" },
  { id: 10, title: "Американська історія X", mediaType: "movie", year: "1998" },
];

const picture =
  '<svg xmlns="http://www.w3.org/2000/svg" width="780" height="439"><rect width="780" height="439" fill="#245"/><circle cx="300" cy="200" r="130" fill="#e94"/><rect x="450" y="90" width="220" height="280" fill="#6c9"/></svg>';

async function stub(page: Page, frame: "ok" | "old" = "ok", day = () => "2027-01-12") {
  await page.route("https://image.tmdb.org/**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: picture }),
  );
  await page.route(/\/api\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/refresh") return route.fulfill({ status: 401, json: {} });
    if (path === "/api/suggest") return route.fulfill({ json: { results: FILMS } });
    if (path === "/api/games/questions" && route.request().url().includes("mode=frame")) {
      if (frame === "old") return route.fulfill({ status: 400, json: { error: "unsupported mode" } });
      const card = {
        tmdbId: 7,
        mediaType: "movie",
        title: ANSWER,
        year: "2001",
        releaseDate: "2001-04-25",
        backdropUrl: "https://image.tmdb.org/t/p/w780/abc.jpg",
        genres: ["Комедія"],
      };
      return route.fulfill({
        json: {
          items: [{ id: "q_01", mode: "frame", prompt: "Що це за фільм?", card, answerId: 7 }],
          meta: { mode: "frame", count: 1, day: day() },
        },
      });
    }
    return route.fulfill({ json: { items: [] } });
  });
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Controls of the game that are smaller than 44 px. */
const small = (page: Page) =>
  page.locator(".framegame").evaluate((root) =>
    Array.from(root.querySelectorAll("button, input, [role=option]"))
      .map((node) => ({ text: node.textContent, box: node.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.height < 43.9 || box.width < 43.9))
      .map(({ text, box }) => `${text} ${box.width}x${box.height}`),
  );

test.use({ timezoneId: "Europe/Kyiv", contextOptions: { reducedMotion: "reduce" } });

for (const width of [320, 1280]) {
  test(`a guest plays the film of the day by keyboard, ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "sets its own width");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      // The stubbed guest refresh answers 401 on purpose.
      if (message.type() === "error" && !message.text().includes("401")) errors.push(message.text());
    });
    const prefetches = new Set<Request>();
    page.on("request", (request) => {
      if (request.url().includes("_rsc=")) prefetches.add(request);
    });
    page.on("requestfinished", (request) => prefetches.delete(request));
    page.on("requestfailed", (request) => prefetches.delete(request));
    await page.clock.setFixedTime(new Date("2027-01-12T12:00:00Z"));
    await page.setViewportSize({ width, height: 800 });
    await stub(page);
    const shot = (name: string) =>
      page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`), fullPage: true });

    await page.goto("/games/frame");
    const input = page.getByRole("combobox", { name: "Назва фільму" });
    await expect(input).toBeVisible();
    await shot("start");

    const choose = async (position: number) => {
      await input.fill("ам");
      await expect(page.getByRole("option")).toHaveCount(4);
      for (let i = 0; i < position; i += 1) await input.press("ArrowDown");
      await input.press("Enter");
    };
    await choose(2);
    await choose(3);
    await choose(4);
    await expect(page.getByText("Рік: 2001", { exact: true })).toBeVisible();
    await expect(input).toBeFocused();
    await expect(page.locator(".framegame__frame img")).toHaveCSS("transition-duration", /^(0s|1e-05s)$/);
    expect(await page.locator("main").innerHTML()).not.toContain(ANSWER);

    await input.fill("ам");
    await expect(page.getByRole("option")).toHaveCount(4);
    await input.press("ArrowDown");
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(await small(page)).toEqual([]);
    await shot("playing");

    await input.press("Enter");
    const heading = page.getByRole("heading", { name: `Вгадано 4/6: «${ANSWER}»` });
    await expect(heading).toBeFocused();
    // Next game at 00:00 UTC, shown as Kyiv time.
    await expect(page.getByText(/о 02:00 за твоїм часом/)).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(await small(page)).toEqual([]);
    await shot("result");
    await page.getByRole("button", { name: "+ Хочу подивитись" }).click();
    await expect(page.getByRole("button", { name: "✓ У «Хочу»" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("dropdate:guest-saves:v1"))).toContain('"tmdbId":7');

    // A reload would cut off the menu's link prefetches, which Next logs as errors.
    expect(errors).toEqual([]);
    await expect.poll(() => prefetches.size).toBe(0);
    await page.reload();
    await expect(heading).toBeVisible();
    await expect.poll(() => prefetches.size).toBe(0);

    // The hub's daily banner prints the build date, which differs from the fixed
    // clock; only the game page is held to a clean console.
    expect(errors).toEqual([]);
    await page.goto("/games");
    const first = page.locator(".game-hub-card").first();
    await expect(first).toContainText("Кадр дня");
    await expect(first).toContainText("4/6");
    await first.scrollIntoViewIfNeeded();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath(`hub-${width}.png`) });
  });
}

test.describe("with animations", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("a new day starts blurred at once, not fading from the sharp frame", async ({ page }) => {
    let day = "2027-01-12";
    await page.clock.install({ time: new Date("2027-01-12T23:59:00Z") });
    await stub(page, "ok", () => day);
    await page.goto("/games/frame");
    const input = page.getByRole("combobox", { name: "Назва фільму" });
    await input.fill("ам");
    await expect(page.getByRole("option")).toHaveCount(4);
    await input.press("ArrowDown");
    await input.press("Enter");
    const image = page.locator(".framegame__frame img");
    await expect(image).toHaveCSS("filter", "blur(0px)");

    day = "2027-01-13";
    await page.clock.fastForward("02:00");
    await expect(page.getByText("Спроба 1 з 6")).toBeVisible();
    // One read without retries: a running transition would still be near sharp.
    const first = await image.evaluate((node) => getComputedStyle(node).filter);
    await expect(image).toHaveCSS("transition-duration", "0.5s, 0.5s");
    await page.waitForTimeout(800);
    expect(first).toBe(await image.evaluate((node) => getComputedStyle(node).filter));
    expect(first).not.toBe("blur(0px)");
  });
});

test("says the game is unavailable on a backend without the mode", async ({ page }, testInfo) => {
  await stub(page, "old");
  await page.goto("/games/frame");
  await expect(page.getByRole("alert").filter({ hasText: "Не вдалося" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Спробувати ще раз" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("old-backend.png") });
});
