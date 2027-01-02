import { expect, test, type Page } from "@playwright/test";

const LONG =
  "Надзвичайно довга назва майбутньої прем’єри, яка не вміщується в один рядок";

const item = (id: number, releaseDate: string, extra = {}) => ({
  id,
  mediaType: "movie",
  title: `Фільм ${id}`,
  releaseDate,
  posterUrl: "",
  popularity: 100 - id,
  ...extra,
});

const ITEMS = [
  item(1, "2027-01-05"),
  item(2, "2027-01-12", { title: LONG }),
  item(3, "2027-01-14", { mediaType: "tv", season: 12, title: LONG }),
  item(4, "2027-01-14", {
    title: "Суперкаліфраджилістикекспіалідоціозність",
  }),
  item(5, "2027-01-16", { mediaType: "tv" }),
];

/** The week of premieres on «/» belongs to the account's home page. */
async function signIn(page: Page) {
  await page.route("**/api/auth/refresh", (route) =>
    route.fulfill({
      json: {
        accessToken: "t",
        user: { id: "u1", email: "viewer@example.com", username: "viewer" },
      },
    }),
  );
  await page.route(/\/api\/saved(\?.*)?$/, (route) =>
    route.fulfill({ json: { items: [] } }),
  );
}

async function stub(page: Page, premieres: number) {
  await page.clock.setFixedTime(new Date("2027-01-12T12:00:00Z"));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/refresh")
      return route.fulfill({ status: 401, json: {} });
    if (path === "/api/premieres")
      return route.fulfill({
        status: premieres,
        json: premieres === 200 ? { items: ITEMS } : {},
      });
    if (path === "/api/health") return route.fulfill({ json: {} });
    return route.fulfill({ status: 404, json: {} });
  });
}

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

const tall = async (page: Page, selector: string) => {
  for (const control of await page.locator(selector).all()) {
    if (!(await control.isVisible())) continue;
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
  }
};

const CALENDAR_CONTROLS = ".calendar button, .calendar-agenda summary";

for (const width of [320, 390, 1280]) {
  test(`a guest browses premieres and sets a reminder, ${width}px`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "sets its own width");
    await page.setViewportSize({ width, height: 900 });
    await stub(page, 200);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const shot = (name: string) =>
      page.screenshot({
        path: testInfo.outputPath(`${name}-${width}.png`),
        fullPage: true,
      });

    await page.goto("/calendar");
    await expect(
      page.getByRole("button", { name: "Усі прем’єри" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("tab", { name: width <= 620 ? "Тиждень" : "Місяць" }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(LONG).first()).toBeVisible();
    await expect(page.locator(".calendar-agenda")).toHaveCount(
      width <= 620 ? 1 : 0,
    );
    // Only a real browser puts the weekday beside a date in the accusative.
    if (width <= 620)
      await expect(
        page.getByRole("heading", { name: "субота, 16 січня" }),
      ).toBeVisible();
    await fits(page);
    await shot("calendar-month");

    if (width <= 620) {
      await page.getByRole("tab", { name: "Місяць" }).click();
      await expect(
        page.getByRole("tab", { name: "Місяць" }),
      ).toHaveAttribute("aria-selected", "true");
      await fits(page);
    }

    await page.getByRole("tab", { name: "Тиждень" }).click();
    await fits(page);
    if (width <= 620) await tall(page, CALENDAR_CONTROLS);
    const remind = page.getByRole("button", { name: `Нагадати: ${LONG}` });
    await remind.first().click();
    const active = page.getByRole("button", { name: `Збережено: ${LONG}` }).first();
    await expect(active).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const notice = page.locator(".reminder-feedback");
    await expect(notice).toContainText("в цьому браузері");
    await expect(notice).toContainText("під дзвіночком на сайті");
    await expect(notice.getByRole("button", { name: "Створити акаунт" })).toBeVisible();
    await fits(page);
    await tall(page, ".reminder-feedback button");
    if (width <= 620) {
      const nav = page.locator(".mobile-nav");
      await expect(nav).toBeVisible();
      const panel = (await notice.boundingBox())!;
      expect(panel.y + panel.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
    }
    if (width === 390) {
      await page.mouse.move(0, 0);
      await expect(notice).toHaveCount(0, { timeout: 8000 });
    }
    await active.click();
    await expect(remind.first()).toHaveAttribute("aria-pressed", "false");
    await notice.getByRole("button", { name: "Закрити" }).click();
    await remind.first().click();
    await notice.getByRole("button", { name: "Інший список" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Підписка" })).toHaveAttribute("aria-pressed", "true");
    await tall(page, ".list-popover button");
    const box = (await dialog.locator(".list-popover__card").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: testInfo.outputPath(`picker-${width}.png`),
    });
    await dialog.getByRole("button", { name: "Хочу подивитись" }).click();
    // The notice about guest saves must not cover the button.
    await dialog.getByRole("button", { name: "Готово" }).click({ timeout: 5000 });
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("У твоєму списку").first()).toBeVisible();
    await fits(page);
    await shot("calendar-week");

    await page.getByRole("button", { name: "Мої" }).click();
    await expect(page).toHaveURL(/\/calendar\?view=my$/);
    await expect(
      page.getByRole("heading", { name: "Мої підписки за датами" }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByText(LONG).first()).toBeAttached();
    await expect(page.getByRole("button", { name: "Мої" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await fits(page);
    await shot("calendar-my");

    await page.evaluate(() => localStorage.clear());
    await signIn(page);
    await page.goto("/");
    const week = page.locator(".calendar-home");
    await week.scrollIntoViewIfNeeded();
    await expect(week.getByRole("link", { name: LONG }).first()).toBeAttached();
    await expect(week.getByText("Релізів немає")).toHaveCount(0);
    await fits(page);
    // The section fades in as it scrolls into view.
    await page.waitForTimeout(1500);
    await week.screenshot({
      path: testInfo.outputPath(`home-week-${width}.png`),
    });

    expect(errors).toEqual([]);
  });

  test(`a server without premieres breaks nothing, ${width}px`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "sets its own width");
    await page.setViewportSize({ width, height: 900 });
    await stub(page, 404);

    await page.goto("/calendar");
    await expect(
      page.getByText("Список прем’єр поки недоступний"),
    ).toBeVisible();
    await fits(page);
    await page.screenshot({
      path: testInfo.outputPath(`calendar-404-${width}.png`),
      fullPage: true,
    });

    await signIn(page);
    await page.goto("/");
    const week = page.locator(".calendar-home");
    await week.scrollIntoViewIfNeeded();
    await expect(
      week.getByText("Список прем’єр поки недоступний"),
    ).toBeVisible();
    await tall(page, ".calendar-home__head a, .calendar-home__strip a");
    await fits(page);
    await week.screenshot({
      path: testInfo.outputPath(`home-404-${width}.png`),
    });
  });
}

test("at 390px shows at least five full rows above the bottom nav and a full one-line hero description", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "sets its own width");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2027-01-12T12:00:00Z"));
  const busyItems = Array.from({ length: 7 }, (_, dayOffset) => {
    const day = String(11 + dayOffset).padStart(2, "0");
    return Array.from({ length: 6 }, (_, idx) =>
      item(dayOffset * 10 + idx + 1, `2027-01-${day}`, {
        title: `Прем’єра ${day}-${idx + 1}`,
      }),
    );
  }).flat();
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/refresh")
      return route.fulfill({ status: 401, json: {} });
    if (path === "/api/premieres")
      return route.fulfill({ status: 200, json: { items: busyItems } });
    if (path === "/api/health") return route.fulfill({ json: {} });
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto("/calendar");
  await expect(page.locator(".calendar-agenda")).toHaveCount(1);
  await expect(page.getByText("Без акаунта дата лише в цьому браузері.")).toBeVisible();
  await fits(page);
  await tall(page, CALENDAR_CONTROLS);

  const heroCheck = await page.evaluate(() => {
    const lead = document.querySelector(".calendar-hero-lead--phone")!;
    const p = lead.closest("p")!;
    const range = document.createRange();
    range.selectNodeContents(lead);
    const rects = range.getClientRects();
    return {
      lines: rects.length,
      fitsWidth:
        lead.getBoundingClientRect().width <= p.getBoundingClientRect().width + 1,
    };
  });
  expect(heroCheck.lines).toBe(1);
  expect(heroCheck.fitsWidth).toBe(true);

  const navTop = (await page.locator(".mobile-nav").boundingBox())!.y;
  const rows = page.locator(".calendar-agenda .calendar-row");
  let visibleCount = 0;
  for (const row of await rows.all()) {
    if (!(await row.isVisible())) continue;
    const box = (await row.boundingBox())!;
    if (box.y + box.height <= navTop) visibleCount += 1;
  }
  expect(visibleCount).toBeGreaterThanOrEqual(5);
});
