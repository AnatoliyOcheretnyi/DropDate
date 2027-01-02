import { expect, test, type Page } from "@playwright/test";

const USER = {
  id: "u1",
  email: "u1@example.com",
  username: "u1",
  isSuperuser: false,
};
const PICKS_KEY = "dropdate:taste-picks:v1";

const GENRES = [
  "action", "comedy", "drama", "scifi", "horror", "thriller",
  "romance", "adventure", "animation", "fantasy", "crime", "docs",
];

const poster = (id: number) => ({
  id,
  mediaType: "movie",
  title: `Фільм ${id}`,
  year: String(1980 + (id % 40)),
  posterUrl: `https://image.tmdb.org/t/p/w500/${id}.jpg`,
});

async function stub(page: Page) {
  const state = {
    signedIn: false,
    down: { posters: false, similar: false },
    saves: [] as [number, string][],
    onboarding: [] as unknown[],
    similarCalls: 0,
  };
  await page.route(/image\.tmdb\.org/, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#345"/></svg>',
    }),
  );
  await page.route(/\/api\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/auth/refresh")
      return state.signedIn
        ? route.fulfill({ json: { user: USER, accessToken: "token" } })
        : route.fulfill({ status: 401, json: {} });
    if (path === "/api/auth/login" || path === "/api/auth/register") {
      state.signedIn = true;
      return route.fulfill({ json: { user: USER, accessToken: "token" } });
    }
    if (path === "/api/discover") {
      if (state.down.posters) return route.fulfill({ status: 502, json: {} });
      const genre = url.searchParams.get("genres")!;
      // One id per genre of the picker, so that no two collide.
      const base = 100 + GENRES.indexOf(genre);
      return route.fulfill({
        json: { results: [poster(base)], page: 1, hasMore: false },
      });
    }
    if (path === "/api/recommendations/similar") {
      state.similarCalls += 1;
      if (state.down.similar) return route.fulfill({ status: 500, json: {} });
      return route.fulfill({
        json: { items: [1, 2, 3, 4, 5].map((n) => poster(n)) },
      });
    }
    if (path === "/api/taste/onboarding") {
      if (request.method() === "POST")
        state.onboarding.push(request.postDataJSON());
      return route.fulfill({
        json: {
          stage: "genre",
          completed: false,
          genreComparisons: 0,
          countryComparisons: 0,
          titleFeedbackCount: 0,
          targetComparisons: 8,
          targetTitleFeedback: 5,
          ...(state.onboarding.length && {
            snoozedUntil: "2099-01-01T00:00:00Z",
          }),
        },
      });
    }
    if (path === "/api/taste") return route.fulfill({ json: { items: [] } });
    if (path === "/api/taste/next")
      return route.fulfill({
        json: { kind: "genre", left: "drama", right: "comedy", round: 1 },
      });
    if (path === "/api/saved" && request.method() === "POST") {
      const body = request.postDataJSON() as {
        tmdbId: number;
        listType: string;
      };
      state.saves.push([body.tmdbId, body.listType]);
    }
    if (path === "/api/saved") return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
  return state;
}

const posters = (page: Page) => page.locator(".taste-picker [aria-pressed]");
const cards = (page: Page) => page.locator(".taste-picker .mood-card");
const show = (page: Page) =>
  page.getByRole("button", { name: "Показати, що мені сподобається" });
const stored = (page: Page) =>
  page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "null"),
    PICKS_KEY,
  );

async function seed(page: Page, ageHours: number, queueOwner?: string) {
  await page.addInitScript(
    ({ ageHours, queueOwner, key }) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      const at = Date.now() - ageHours * 3600_000;
      localStorage.setItem(
        key,
        JSON.stringify({
          v: 1,
          items: [{ tmdbId: 77, mediaType: "movie", title: "Обраний", at }],
        }),
      );
      if (queueOwner)
        localStorage.setItem(
          "dropdate:guest-saves:v1",
          JSON.stringify({
            v: 1,
            owner: queueOwner,
            items: [
              {
                tmdbId: 88,
                mediaType: "movie",
                title: "Чужий",
                status: "released",
                nextRelease: "",
                listTypes: ["watchlist"],
                at,
              },
            ],
          }),
        );
    },
    { ageHours, queueOwner, key: PICKS_KEY },
  );
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "sets its own width");
});

test("a title the guest saved is not advised again after a reload", async ({
  page,
}) => {
  await stub(page);
  await page.goto("/mood");
  await posters(page).nth(0).click();
  await show(page).click();
  await expect(cards(page)).toHaveCount(5);

  await cards(page)
    .filter({ hasText: "Фільм 3" })
    .getByRole("button", { name: "+ У список" })
    .click();
  await page
    .locator(".list-popover__card")
    .getByText("Хочу подивитись", { exact: false })
    .first()
    .click();
  // The card stays under the finger, with its badge.
  await expect(cards(page)).toHaveCount(5);
  await expect(
    cards(page).filter({ hasText: "Фільм 3" }).getByText("Списки · 1"),
  ).toBeVisible();

  await page.reload();
  await expect(posters(page).and(page.locator("[aria-pressed=true]"))).toHaveCount(1);
  await show(page).click();
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).filter({ hasText: "Фільм 3" })).toHaveCount(0);
});

for (const mode of ["login", "register"] as const) {
  test(`the ${mode} form sends the pick once; the taste step waits`, async ({
    page,
  }) => {
    const state = await stub(page);
    await page.goto("/mood");
    await posters(page).nth(0).click();
    // A pick alone is not a saved title: nothing is announced to the guest.
    await expect(page.locator(".saved-sync-notice")).toHaveCount(0);

    await page.getByRole("button", { name: "Увійти" }).first().click();
    const dialog = page.getByRole("dialog");
    if (mode === "register")
      await dialog.locator(".auth-tabs button").nth(1).click();
    await dialog.locator("input[type=email]").fill("u1@example.com");
    await dialog.locator("input[name=password]").fill("Passw0rd!long");
    await dialog.locator("button[type=submit]").click();

    await expect
      .poll(() => state.saves.map(([, list]) => list))
      .toEqual(["liked"]);
    await expect(page.locator(".taste-picker")).toHaveCount(0);

    // Without a page load, by the site's own link.
    await page.locator('a[href="/"]:visible').first().click();
    await expect
      .poll(() => state.onboarding)
      .toEqual([{ action: "snooze", days: 90 }]);
    await expect(page.locator(".taste-onboarding")).toHaveCount(0);
    await expect
      .poll(async () => (await stored(page))?.transfer)
      .toBeUndefined();
    await page.reload();
    await page.waitForTimeout(1000);
    await expect(page.locator(".taste-onboarding")).toHaveCount(0);
    expect(state.saves).toHaveLength(1);
    expect(state.onboarding).toHaveLength(1);

    // Asked for from the profile, the step still opens.
    await page.goto("/?taste=1");
    await expect(page.locator(".taste-onboarding")).toBeVisible();
  });
}

test("without picks the taste step still appears", async ({ page }) => {
  const state = await stub(page);
  state.signedIn = true;
  await page.goto("/");
  await expect(page.locator(".taste-onboarding")).toBeVisible();
  expect(state.onboarding).toEqual([]);
});

test("a pick older than a day is asked about and not sent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seed(page, 30);
  const state = await stub(page);
  state.signedIn = true;
  await page.goto("/mood");
  const notice = page.locator(".saved-sync-notice");
  await expect(notice).toContainText("у цей акаунт?");
  await page.waitForTimeout(500);
  expect(state.saves).toEqual([]);
  await notice.getByRole("button", { name: "Прибрати" }).click();
  await expect.poll(() => stored(page)).toBeNull();
  await page.reload();
  await page.waitForTimeout(1000);
  expect(state.saves).toEqual([]);
});

// A queue another account waits for was offered here before. It is not now: it
// stays for its owner, and only the guest's fresh pick goes into this account.
test("a queue of another account is neither offered nor sent", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seed(page, 1, "someone-else");
  const state = await stub(page);
  state.signedIn = true;
  await page.goto("/mood");
  await expect.poll(() => state.saves).toEqual([[77, "liked"]]);
  await page.waitForTimeout(500);
  await expect(page.locator(".saved-sync-notice")).not.toContainText("Чужий");
  await expect(page.locator(".saved-sync-notice")).not.toContainText(
    "у цей акаунт?",
  );
  expect(state.saves).toEqual([[77, "liked"]]);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("dropdate:guest-saves:v1") ?? "null"),
    ),
  ).toMatchObject({ items: [{ tmdbId: 88, owner: "someone-else" }] });
});

test("failed posters and advice offer another try, at 320px", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const state = await stub(page);
  state.down.posters = true;
  await page.goto("/mood");
  const retry = page
    .locator(".taste-picker")
    .getByRole("button", { name: "Спробувати ще" });
  await expect(retry).toBeVisible({ timeout: 20_000 });
  state.down.posters = false;
  await retry.click();
  await expect(posters(page)).toHaveCount(12);

  state.down.similar = true;
  await posters(page).nth(0).click();
  await show(page).click();
  await expect(retry).toBeVisible({ timeout: 20_000 });
  expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
  state.down.similar = false;
  await retry.click();
  await expect(cards(page)).toHaveCount(5);

  // Three picked: the fourth is refused, and says why.
  await posters(page).nth(1).click();
  await posters(page).nth(2).click();
  await posters(page).nth(3).click({ force: true });
  await expect(page.locator(".taste-picker [aria-pressed=true]")).toHaveCount(3);
  await expect(posters(page).nth(3)).toHaveAttribute("aria-disabled", "true");

  // Contrast of every text in the block against what is behind it.
  await show(page).click();
  await expect(cards(page).first()).toBeVisible();
  await page.waitForTimeout(500);
  const low = await page.evaluate(() => {
    const parse = (value: string) =>
      (value.match(/[\d.]+/g) ?? []).map(Number);
    const over = (top: number[], under: number[]) => {
      const a = top[3] ?? 1;
      return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a));
    };
    const background = (element: Element): number[] => {
      const chain: number[][] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if ((color[3] ?? 1) > 0) chain.push(color);
      }
      return chain.reverse().reduce((under, top) => over(top, under), [0, 0, 0]);
    };
    const light = (color: number[]) =>
      color
        .map((c) => c / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const result: string[] = [];
    let checked = 0;
    for (const element of document.querySelectorAll(".taste-picker *")) {
      const text = [...element.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent!.trim())
        .join("");
      if (!text || element.closest(".visually-hidden, [disabled], img")) continue;
      const style = getComputedStyle(element);
      const behind = background(element);
      const a = light(over(parse(style.color), behind));
      const b = light(behind);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      checked += 1;
      if (ratio < 4.5)
        result.push(`${element.className} «${text}» ${ratio.toFixed(2)}`);
    }
    return { checked, result };
  });
  console.log("contrast checked", low.checked, JSON.stringify(low.result));
  expect(low.result).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("edges-320.png"),
    fullPage: true,
  });
});

// The mark of sent picks must outlive page loads until the snooze is confirmed.
test("after a reload away from home the taste step still does not ask", async ({
  page,
}) => {
  const state = await stub(page);
  await page.goto("/mood");
  await posters(page).nth(0).click();
  state.signedIn = true;
  await page.reload();
  await expect.poll(() => state.saves.length).toBe(1);
  await page.reload();
  await page.waitForTimeout(1500);
  await page.goto("/");
  await expect
    .poll(() => state.onboarding)
    .toEqual([{ action: "snooze", days: 90 }]);
  await expect(page.locator(".taste-onboarding")).toHaveCount(0);
});

/** A guest queue with no owner, and one pick, in place before the page loads. */
async function seedQueue(
  page: Page,
  queued: number,
  pickAgeHours: number,
  sameTitle = false,
) {
  await page.addInitScript(
    ({ queued, pickAgeHours, sameTitle, key }) => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      const title = (tmdbId: number) => ({
        tmdbId,
        mediaType: "movie",
        title: `Збережений ${tmdbId}`,
      });
      localStorage.setItem(
        "dropdate:guest-saves:v1",
        JSON.stringify({
          v: 1,
          items: Array.from({ length: queued }, (_, n) => ({
            ...title(1000 + n),
            status: "released",
            nextRelease: "",
            listTypes: ["watchlist"],
            at: Date.now(),
          })),
        }),
      );
      localStorage.setItem(
        key,
        JSON.stringify({
          v: 1,
          items: [
            {
              ...title(sameTitle ? 1000 : 77),
              at: Date.now() - pickAgeHours * 3600_000,
            },
          ],
        }),
      );
    },
    { queued, pickAgeHours, sameTitle, key: PICKS_KEY },
  );
}

for (const [name, sameTitle, total] of [
  ["another title", false, 2],
  ["the same title", true, 2],
] as const) {
  test(`an old pick beside a fresh save of ${name} waits for a yes`, async ({
    page,
  }) => {
    await seedQueue(page, 1, 48, sameTitle);
    const state = await stub(page);
    state.signedIn = true;
    await page.goto("/mood");
    const notice = page.locator(".saved-sync-notice");
    await expect(notice).toContainText("у цей акаунт?");
    await page.reload();
    await expect(notice).toContainText("у цей акаунт?");
    await page.waitForTimeout(500);
    expect(state.saves).toEqual([]);
    await notice.getByRole("button", { name: "Додати" }).click();
    await expect.poll(() => state.saves.length).toBe(total);
    expect(state.saves.map(([, list]) => list).sort()).toEqual([
      "liked",
      "watchlist",
    ]);
  });
}

test("a pick a full queue had no room for follows in the same sign-in", async ({
  page,
}) => {
  await seedQueue(page, 50, 1);
  const state = await stub(page);
  state.signedIn = true;
  await page.goto("/mood");
  await expect.poll(() => state.saves.length, { timeout: 20_000 }).toBe(51);
  expect(state.saves.filter(([id]) => id === 77)).toEqual([[77, "liked"]]);
  await page.reload();
  await page.waitForTimeout(1000);
  expect(state.saves).toHaveLength(51);
  expect((await stored(page)).items).toEqual([]);
});

test("an old pick behind a full queue is asked about once there is room", async ({
  page,
}) => {
  await seedQueue(page, 50, 48);
  const state = await stub(page);
  state.signedIn = true;
  await page.goto("/mood");
  await expect.poll(() => state.saves.length, { timeout: 20_000 }).toBe(50);
  const notice = page.locator(".saved-sync-notice");
  await expect(notice).toContainText("у цей акаунт?");
  await page.waitForTimeout(500);
  expect(state.saves).toHaveLength(50);
  await notice.getByRole("button", { name: "Додати" }).click();
  await expect.poll(() => state.saves.length).toBe(51);
  expect(state.saves[50]).toEqual([77, "liked"]);
});

test("slow posters and advice say that they are loading", async ({ page }) => {
  await stub(page);
  let posters_ = () => {};
  let advice = () => {};
  const postersGate = new Promise<void>((resolve) => (posters_ = resolve));
  const adviceGate = new Promise<void>((resolve) => (advice = resolve));
  await page.route(/\/api\/discover/, async (route) => {
    await postersGate;
    await route.fallback();
  });
  await page.route(/\/api\/recommendations\/similar/, async (route) => {
    await adviceGate;
    await route.fallback();
  });
  await page.goto("/mood");
  const picker = page.locator(".taste-picker");
  await expect(picker.getByText("Завантажуємо постери…").first()).toBeVisible();
  posters_();
  await expect(posters(page)).toHaveCount(12);
  await posters(page).nth(0).click();
  await show(page).click();
  await expect(picker.getByText("Шукаємо поради…").first()).toBeVisible();
  advice();
  await expect(cards(page)).toHaveCount(5);
  await expect(picker.getByText("Шукаємо поради…")).toHaveCount(0);
});

test("an unconfirmed snooze is tried again after a reload, without the step", async ({
  page,
}) => {
  const state = await stub(page);
  let down = true;
  let refused = 0;
  await page.route(/\/api\/taste\/onboarding/, async (route) => {
    if (!down || route.request().method() !== "POST") return route.fallback();
    refused += 1;
    await route.fulfill({ status: 500, json: {} });
  });
  await page.goto("/mood");
  await posters(page).nth(0).click();
  state.signedIn = true;
  await page.reload();
  await expect.poll(() => state.saves.length).toBe(1);

  await page.goto("/");
  await expect.poll(() => refused).toBeGreaterThan(0);
  await expect(page.locator(".taste-onboarding")).toHaveCount(0);
  expect((await stored(page)).transfer).toMatchObject({
    state: "sent",
    userId: "u1",
  });

  await page.goto("/mood");
  await page.reload();
  down = false;
  await page.goto("/");
  await expect
    .poll(() => state.onboarding)
    .toEqual([{ action: "snooze", days: 90 }]);
  await expect.poll(async () => (await stored(page))?.transfer).toBeUndefined();
  await expect(page.locator(".taste-onboarding")).toHaveCount(0);
  expect(state.saves).toHaveLength(1);
});

test("signing in on the home page does not bring the taste step up", async ({
  page,
}) => {
  const state = await stub(page);
  await page.goto("/mood");
  await posters(page).nth(0).click();
  await page.goto("/");
  await page.getByRole("button", { name: "Увійти" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=email]").fill("u1@example.com");
  await dialog.locator("input[name=password]").fill("Passw0rd!long");
  await dialog.locator("button[type=submit]").click();
  await expect.poll(() => state.saves.length).toBe(1);
  await expect
    .poll(() => state.onboarding)
    .toEqual([{ action: "snooze", days: 90 }]);
  await expect(page.locator(".taste-onboarding")).toHaveCount(0);
  await page.reload();
  await page.waitForTimeout(1500);
  await expect(page.locator(".taste-onboarding")).toHaveCount(0);
});
