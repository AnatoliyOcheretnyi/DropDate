import { expect, test, type Page } from "@playwright/test";

const TEXT =
  "Збережено в цьому браузері. Створи акаунт, щоб не загубити й отримувати нагадування";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-01-12T12:00:00Z"));
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/refresh")
      return route.fulfill({ status: 401, json: {} });
    if (path === "/api/bulk-refresh") {
      const { items } = route.request().postDataJSON() as {
        items: { clientId: string }[];
      };
      return route.fulfill({
        json: {
          results: items.map(({ clientId }) => ({
            clientId,
            info: { nextRelease: "2027-01-15" },
          })),
        },
      });
    }
    if (path.startsWith("/api/details"))
      return route.fulfill({
        json: {
          details: {
            id: 7,
            mediaType: "movie",
            title: "Той, що вийшов",
            overview: "Опис",
            releaseDate: "2020-05-01",
            status: "Released",
          },
          recommendations: [
            {
              id: 8,
              mediaType: "movie",
              title:
                "Надзвичайно довга назва майбутньої прем’єри, яка не вміщується в один рядок",
            },
          ],
        },
      });
    return route.fulfill({ json: {} });
  });
});

async function fits(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

const stored = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("dropdate:guest-saves:v1") ?? "null") as {
        items: { tmdbId: number; listTypes: string[]; nextRelease: string }[];
      } | null,
  );

for (const width of [320, 1280]) {
  test(`a guest sees and changes what was saved, ${width}px`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "sets its own width");
    await page.setViewportSize({ width, height: 800 });
    const shot = (name: string) =>
      page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`) });

    await page.goto("/title/movie/7");
    const panel = page.locator(".details-primary-actions");
    await panel.scrollIntoViewIfNeeded();
    await panel.getByRole("button", { name: "Хочу подивитись" }).click();
    const notice = page.locator(".saved-sync-notice");
    await expect(notice).toContainText(TEXT);
    // The toast with «Скасувати» and the notice must not cover each other.
    const toast = (await page.locator(".toast").first().boundingBox())!;
    const cover = (await notice.boundingBox())!;
    expect(
      toast.y + toast.height <= cover.y ||
        toast.y >= cover.y + cover.height ||
        toast.x + toast.width <= cover.x ||
        toast.x >= cover.x + cover.width,
    ).toBe(true);
    if (width === 320)
      for (const button of await panel.locator("button").all())
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
    for (const button of await notice.getByRole("button").all())
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
    await expect(
      panel.getByRole("button", { name: "Хочу подивитись" }),
    ).toHaveAttribute("aria-pressed", "true");
    await fits(page);
    await shot("title");
    await notice.getByRole("button", { name: "Зрозуміло" }).click();
    await expect(notice).toHaveCount(0);

    await page.goto("/saved");
    await expect(page.getByText("Той, що вийшов").first()).toBeVisible();
    await fits(page);
    await shot("saved");

    await page.goto("/calendar?view=my");
    await expect(page.getByText("Календар поки порожній")).toHaveCount(0);
    await fits(page);
    await shot("calendar");

    await page.goto("/games/wheel");
    await expect(page.getByText("У колесі: 1 з 1")).toBeVisible();
    await fits(page);
    await shot("wheel");

    await page.reload();
    await expect(page.getByText("У колесі: 1 з 1")).toBeVisible();

    await page.goto("/saved");
    const remove = page.getByRole("button", { name: /Прибрати/ }).first();
    await remove.scrollIntoViewIfNeeded();
    await remove.focus();
    await fits(page);
    await shot("card");
    await remove.click();
    await expect.poll(() => stored(page)).toBeNull();
    await shot("removed");
  });
}

test("a film saved without a date gets one in the background", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "dropdate:guest-saves:v1",
      JSON.stringify({
        v: 1,
        items: [
          {
            tmdbId: 9,
            mediaType: "movie",
            title: "Ще не вийшов",
            status: "released",
            nextRelease: "",
            listTypes: ["watchlist"],
            at: new Date("2027-01-12T11:00:00Z").getTime(),
          },
        ],
      }),
    ),
  );
  await page.goto("/calendar?view=my");
  await expect
    .poll(async () => (await stored(page))?.items[0].nextRelease)
    .toBe("2027-01-15");
  await expect(page.getByText("Ще не вийшов").first()).toBeAttached();
});

const UPCOMING = "Майбутній фільм";

test("a card save gets a date everywhere, is changed and is replayed once after sign-in", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "sets its own width");
  await page.setViewportSize({ width: 320, height: 800 });
  const posted: Record<string, unknown>[] = [];
  let signedIn = false;
  await page.route("**/api/auth/refresh", (route) =>
    signedIn
      ? route.fulfill({
          json: {
            accessToken: "test-token",
            user: { id: "u1", email: "guest@example.test" },
          },
        })
      : route.fulfill({ status: 401, json: {} }),
  );
  await page.route(/\/api\/saved(\?.*)?$/, (route) => {
    if (route.request().method() === "POST")
      posted.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ json: { items: [] } });
  });

  // What a card leaves behind: no date and the default status.
  await page.goto("/legal/privacy");
  await page.evaluate(
    (title) =>
      localStorage.setItem(
        "dropdate:guest-saves:v1",
        JSON.stringify({
          v: 1,
          items: [
            {
              tmdbId: 7,
              mediaType: "movie",
              title,
              status: "released",
              nextRelease: "",
              listTypes: ["watchlist"],
              at: new Date("2027-01-12T11:00:00Z").getTime(),
            },
          ],
        }),
      ),
    UPCOMING,
  );
  await page.reload();
  const notice = page.locator(".saved-sync-notice");
  await expect(notice).toContainText(TEXT);
  await expect
    .poll(async () => (await stored(page))?.items[0]?.nextRelease)
    .toBe("2027-01-15");
  await fits(page);
  await page.screenshot({ path: testInfo.outputPath("home-320.png") });

  // The home page's other sections have no data here: they get a failed answer.
  const others = /\/api\/(?!auth\/|bulk-refresh)/;
  await page.route(others, (route) => route.fulfill({ status: 404, json: {} }));
  await page.goto("/");
  const strip = page.locator(".calendar-home__strip");
  await expect(strip).toContainText(
    "Ти стежиш за 1 фільмом чи серіалом — найближчий реліз",
  );
  await expect(strip.getByRole("link", { name: "Мій список" })).toBeVisible();
  await strip.scrollIntoViewIfNeeded();
  await fits(page);
  await page.screenshot({ path: testInfo.outputPath("strip-320.png") });
  await page.unroute(others);

  await page.goto("/calendar?view=my");
  await expect(page.getByText(UPCOMING).first()).toBeAttached();

  await page.goto("/games/wheel");
  await expect(page.getByText("У колесі: 1 з 1")).toBeVisible();
  await page.getByLabel("Уже вийшли").check();
  await expect(page.getByText("У колесі: 0 з 1")).toBeVisible();

  await page.goto("/saved");
  await expect(page.getByText(UPCOMING).first()).toBeVisible();

  // The choice is changed on the title page: only what is left is replayed.
  await page.goto("/title/movie/7");
  await page
    .locator(".details-primary-actions")
    .getByRole("button", { name: "Переглянуто" })
    .click();
  await expect
    .poll(async () => (await stored(page))?.items[0])
    .toMatchObject({ listTypes: ["watched"] });

  signedIn = true;
  await page.reload();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({ tmdbId: 7, listType: "watched" });
  await expect.poll(() => stored(page)).toBeNull();
  await page.reload();
  await page.waitForTimeout(1500);
  expect(posted).toHaveLength(1);
});

test("a guest's own verdict, taken back, leaves the owner's one to be replayed", async ({
  page,
}) => {
  const posted: Record<string, unknown>[] = [];
  let signedIn = false;
  await page.route("**/api/auth/refresh", (route) =>
    signedIn
      ? route.fulfill({
          json: {
            accessToken: "test-token",
            user: { id: "u1", email: "guest@example.test" },
          },
        })
      : route.fulfill({ status: 401, json: {} }),
  );
  await page.route(/\/api\/saved(\?.*)?$/, (route) => {
    if (route.request().method() === "POST")
      posted.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ json: { items: [] } });
  });
  // A replay for u1 began and was cut off: the queue is theirs and hidden.
  await page.goto("/legal/privacy");
  await page.evaluate(() =>
    localStorage.setItem(
      "dropdate:guest-saves:v1",
      JSON.stringify({
        v: 1,
        owner: "u1",
        items: [
          {
            tmdbId: 7,
            mediaType: "movie",
            title: "Той, що вийшов",
            status: "released",
            nextRelease: "2020-05-01",
            listTypes: ["favorite"],
            at: new Date("2027-01-12T11:00:00Z").getTime(),
          },
        ],
      }),
    ),
  );

  await page.goto("/title/movie/7");
  const watched = page
    .locator(".details-primary-actions")
    .getByRole("button", { name: "Переглянуто" });
  await expect(watched).toHaveAttribute("aria-pressed", "false");
  await watched.click();
  await expect(watched).toHaveAttribute("aria-pressed", "true");
  await watched.click();
  await expect(watched).toHaveAttribute("aria-pressed", "false");
  await expect
    .poll(async () => (await stored(page))?.items[0]?.listTypes)
    .toEqual(["favorite"]);

  signedIn = true;
  await page.reload();
  await expect.poll(() => stored(page)).toBeNull();
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ tmdbId: 7, listType: "favorite" });
});
