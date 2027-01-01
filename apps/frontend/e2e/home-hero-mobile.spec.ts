import { expect, test } from "@playwright/test";

const upcomingDate = () => {
  const date = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const spotlight = {
  id: 9901,
  mediaType: "movie" as const,
  title: "Зоряний горизонт",
  year: "2027",
  posterUrl: "",
};

const details = {
  ...spotlight,
  releaseDate: upcomingDate(),
  networks: ["IMAX"],
  genres: ["Фантастика", "Пригоди"],
  overview:
    "Екіпаж далекого рейсу знаходить загублену станцію за межами відомої системи і має вирішити, чи варто повертатися додому.",
  voteAverage: 8.4,
  voteCount: 1240,
};

for (const width of [320, 360, 390, 430, 1280]) {
  test(`home hero fits and buttons are clickable at ${width}px`, async ({
    page,
  }) => {
    let asleep = true;

    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (asleep) {
        // Stay asleep until the cold-start overlay appears so wake finish()
        // invalidates queries and refetches /api/home even when SSR had no backend.
        await route.fulfill({ status: 503, json: { message: "asleep" } });
        return;
      }
      if (url.pathname === "/api/health") {
        await route.fulfill({ json: { status: "ok" } });
        return;
      }
      if (url.pathname === "/api/home") {
        await route.fulfill({
          json: {
            upcoming: { movies: [spotlight], series: [] },
            popular: { movies: [], series: [] },
            topRated: { movies: [], series: [] },
          },
        });
        return;
      }
      if (url.pathname === "/api/details") {
        await route.fulfill({ json: { details } });
        return;
      }
      if (url.pathname === "/api/taste/onboarding") {
        await route.fulfill({ json: { completed: true, stage: "completed" } });
        return;
      }
      if (url.pathname === "/api/auth/refresh") {
        await route.fulfill({ status: 401, json: { error: "unauthorized" } });
        return;
      }
      if (url.pathname === "/api/saved") {
        await route.fulfill({ json: { items: [] } });
        return;
      }
      if (url.pathname === "/api/notifications") {
        await route.fulfill({ json: { items: [], unreadCount: 0 } });
        return;
      }
      await route.fulfill({
        json: { items: [], results: [], movies: [], series: [], status: "ok" },
      });
    });

    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");

    const hero = page.locator(".home-hero");
    const copy = page.locator(".home-hero__copy");
    const meta = page.locator(".home-hero__meta");
    const overview = page.locator(".home-hero__overview");
    const cta = page.locator(".home-hero__cta");
    const countdown = page.locator(".hero-countdown");
    const remindButton = hero.getByRole("button", {
      name: "Нагадати",
    });
    const detailsLink = hero.getByRole("link", { name: "Детальніше" });

    const coldstart = page.locator(".coldstart");
    await expect(coldstart).toBeVisible({ timeout: 15_000 });
    asleep = false;
    await expect(coldstart).toHaveCount(0, { timeout: 15_000 });
    await expect(overview).toBeVisible();
    await expect(countdown).toBeVisible();
    await expect(remindButton).toBeVisible();
    await expect(detailsLink).toBeVisible();

    await page.evaluate(async () => {
      await document.fonts.ready;
    });

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(scrollWidth).toBeLessThanOrEqual(width);

    if (width < 1280) {
      const [copyBox, overviewBox, ctaBox, remindBox, detailsBox, countdownBox] =
        await Promise.all([
          copy.boundingBox(),
          overview.boundingBox(),
          cta.boundingBox(),
          remindButton.boundingBox(),
          detailsLink.boundingBox(),
          countdown.boundingBox(),
        ]);

      expect(copyBox).not.toBeNull();
      expect(overviewBox).not.toBeNull();
      expect(ctaBox).not.toBeNull();
      expect(remindBox).not.toBeNull();
      expect(detailsBox).not.toBeNull();
      expect(countdownBox).not.toBeNull();

      // Countdown sits strictly below the action buttons and never overlaps them.
      expect(countdownBox!.y).toBeGreaterThanOrEqual(ctaBox!.y + ctaBox!.height - 1);
      expect(countdownBox!.y).toBeGreaterThanOrEqual(
        remindBox!.y + remindBox!.height - 1,
      );
      expect(countdownBox!.y).toBeGreaterThanOrEqual(
        detailsBox!.y + detailsBox!.height - 1,
      );

      // Overview spans the full copy column width.
      expect(overviewBox!.width).toBeGreaterThanOrEqual(copyBox!.width - 2);

      // Meta chips sit horizontally in a row instead of being squeezed into a narrow column.
      const chipTops = await meta
        .locator("li")
        .evaluateAll((items) => items.map((el) => el.getBoundingClientRect().top));
      expect(chipTops.length).toBeGreaterThanOrEqual(2);
      expect(Math.abs(chipTops[1] - chipTops[0])).toBeLessThanOrEqual(2);

      // Primary button stays >= 44px tall and can actually be tapped on a phone.
      expect(remindBox!.height).toBeGreaterThanOrEqual(44);
      expect(detailsBox!.height).toBeGreaterThanOrEqual(44);
    }
    await remindButton.click();
    const active = hero.getByRole("button", { name: "Нагадаємо" });
    await expect(active).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator(".reminder-feedback").getByText(/збережено в цьому браузері/i),
    ).toBeVisible();
    const notice = page.locator(".reminder-feedback");
    if (width <= 720) {
      const panel = (await notice.boundingBox())!;
      const nav = page.locator(".mobile-nav");
      await expect(nav).toBeVisible();
      expect(panel.y + panel.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
    }
    await notice.getByRole("button", { name: "Інший список" }).click();
    const picker = page.getByRole("dialog");
    await expect(picker.getByRole("button", { name: "Підписка" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    await active.click();
    await expect(remindButton).toHaveAttribute("aria-pressed", "false");
    await notice.getByRole("button", { name: "Створити акаунт" }).click();
    await expect(page.getByRole("dialog").locator('input[type="email"]')).toBeVisible();
  });
}
