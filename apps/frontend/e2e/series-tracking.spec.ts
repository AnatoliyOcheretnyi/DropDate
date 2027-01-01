import { expect, test, type Page } from "@playwright/test";

// The series page against a stubbed API with a little state: invented data, no backend.
const ID = 900001;
const LONG =
  "Надзвичайно довга назва вигаданого серіалу про пригоди доглядача маяка та його дуже балакучого кота";

type Call = { method: string; path: string; body?: Record<string, unknown> };
type Tracking = Record<string, unknown>;

async function stub(page: Page, options: { auth?: boolean; title?: string; tracking?: Tracking } = {}) {
  const { auth = true, title = "Тиха гавань" } = options;
  const calls: Call[] = [];
  const state = {
    fail: false,
    tracking: options.tracking ?? {
      inProgress: true, completed: false, rewatch: false, seasonNumber: 2, episodeNumber: 3, availability: "aired",
    },
    marks: [{ seasonNumber: 1, episodeNumber: 1, watched: true }] as Array<Record<string, unknown>>,
    lists: ["watchlist"],
  };
  await page.route(/image\.tmdb\.org/, (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let body: Record<string, unknown> | undefined;
    try { body = route.request().postDataJSON() ?? undefined; } catch { body = undefined; }
    calls.push({ method, path, body });
    if (state.fail && method !== "GET" && path.startsWith("/api/episodes")) return route.abort("internetdisconnected");
    let json: unknown = { items: [], results: [], movies: [], series: [], anime: [] };
    if (path === "/api/auth/refresh") {
      if (!auth) return route.fulfill({ status: 401, json: {} });
      json = { accessToken: "stub", expiresAt: "2099-01-01T00:00:00Z", user: { id: "stub-user", username: "viewer", email: "viewer@example.com" } };
    } else if (path === "/api/details") {
      json = { details: {
        id: ID, mediaType: "tv", title, overview: "Вигадана історія.", status: "Returning Series",
        firstAirDate: "2023-03-10", voteAverage: 8, voteCount: 10, genres: ["Драма"], seasonCount: 2, episodeCount: 8,
        seasons: [1, 2].map((n) => ({ seasonNumber: n, name: `Сезон ${n}`, episodeCount: 4, airDate: "2024-04-05" })),
        cast: [],
      } };
    } else if (path.startsWith("/api/saved")) {
      if (method === "GET") {
        json = { items: state.lists.length ? [{ id: ID, tmdbId: ID, mediaType: "tv", type: "series", title, source: "tmdb", status: "released", nextRelease: "", listTypes: state.lists }] : [] };
      } else {
        state.lists = [];
        json = {};
      }
    } else if (path === "/api/episodes/tracking") {
      if (method === "POST") {
        state.tracking = "inProgress" in body!
          ? { ...state.tracking, inProgress: body!.inProgress }
          : { inProgress: true, completed: false, rewatch: false, seasonNumber: body!.seasonNumber, episodeNumber: body!.episodeNumber, availability: "aired" };
      }
      json = { tracking: state.tracking };
    } else if (path === "/api/episodes") {
      if (method === "POST") json = {};
      else json = { items: state.marks };
    } else if (path === "/api/taste/onboarding") json = { completed: true, stage: "completed" };
    else if (path === "/api/notifications") json = { items: [], unreadCount: 0 };
    await route.fulfill({ json });
  });
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { status: "ok" } }),
  );
  const writes = (path: string) => calls.filter((c) => c.path === path && c.method !== "GET");
  const reads = (path: string) => calls.filter((c) => c.path === path && c.method === "GET").length;
  return { calls, state, writes, reads };
}

const open = async (page: Page) => {
  await page.goto(`/title/tv/${ID}`);
  await expect(page.locator("h1").first()).toBeVisible();
};
const season = (page: Page, n: number) => page.locator(".episode-tracker summary").nth(n - 1);

test("shows the position without opening a season and changes it from an episode", async ({ page }) => {
  const api = await stub(page);
  await open(page);

  await expect(page.locator(".tracking-status")).toContainText("Дивлюся зараз · Сезон 2 · Серія 3");
  await expect(season(page, 2)).toContainText("Зараз тут: серія 3");
  await expect(page.locator(".tracking-panel")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: /^(Сезон|Серія)$/ })).toHaveCount(0);

  await season(page, 2).click();
  await expect(page.locator('article[aria-current="true"]')).toContainText("Зараз тут");
  await expect(page.getByRole("button", { name: "Зробити поточною: сезон 2, серія 3" })).toHaveCount(0);

  // Keyboard: the control is reachable, shows focus and keeps it after the change.
  const make = page.getByRole("button", { name: "Зробити поточною: сезон 2, серія 4" });
  await page.locator(".episode-tracker details[open]").getByRole("button", { name: "Позначити переглянутим: серія 4" }).focus();
  await page.keyboard.press("Tab");
  await expect(make).toBeFocused();
  expect(await make.locator(".episode-tracker__pin").evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  expect((await make.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Enter");

  await expect(season(page, 2)).toContainText("Зараз тут: серія 4");
  await expect(page.locator(".episode-tracker__current.is-here")).toBeFocused();
  expect(api.writes("/api/episodes/tracking").map((c) => c.body)).toEqual([{ tmdbId: ID, seasonNumber: 2, episodeNumber: 4 }]);
  expect(api.writes("/api/episodes")).toEqual([]);
});

test("stop, start and the list buttons do not write to each other", async ({ page }) => {
  const api = await stub(page);
  await open(page);
  const hint = page.getByText("Серіал уже в прогресі, а список сам не зміниться.", { exact: false });
  await expect(hint).toBeVisible();

  await page.getByRole("button", { name: "Припинити дивитися" }).click();
  await expect(page.getByRole("button", { name: "Продовжити дивитися" })).toBeVisible();
  await expect(page.locator(".tracking-status")).toContainText("Позначки й оцінки залишаться.");
  await expect(season(page, 2)).toContainText("Зупинка: серія 3");
  await expect(hint).toHaveCount(0);
  await page.getByRole("button", { name: "Продовжити дивитися" }).click();
  await expect(hint).toBeVisible();
  expect(api.writes("/api/episodes/tracking").map((c) => c.body)).toEqual([
    { tmdbId: ID, inProgress: false },
    { tmdbId: ID, inProgress: true },
  ]);
  expect(api.calls.filter((c) => c.path.startsWith("/api/saved") && c.method !== "GET")).toEqual([]);

  await page.getByRole("button", { name: /Хочу подивитись/ }).first().click();
  await expect(hint).toHaveCount(0);
  await expect(page.locator(".tracking-status")).toContainText("Дивлюся зараз");
  expect(api.writes("/api/episodes/tracking")).toHaveLength(2);
});

test("episode marks, rating and season actions still write and refresh tracking", async ({ page }) => {
  const api = await stub(page);
  await open(page);
  await season(page, 1).click();
  const actions: Array<[() => Promise<unknown>, Record<string, unknown>]> = [
    [() => page.getByRole("button", { name: "Позначити переглянутим: серія 2" }).click(), { seasonNumber: 1, episodeNumber: 2, watched: true }],
    [() => page.getByRole("button", { name: "Скасувати перегляд: серія 1" }).click(), { seasonNumber: 1, episodeNumber: 1, watched: false }],
    [() => page.locator(".episode-tracker details[open]").getByLabel("Оцінка серії 3").selectOption("9"), { seasonNumber: 1, episodeNumber: 3, rating: 9 }],
    [() => page.getByRole("button", { name: "✓ Переглянуто все" }).first().click(), { seasonNumber: 1, episodeCount: 4, watched: true }],
    [() => page.getByRole("button", { name: "Скинути сезон" }).first().click(), { seasonNumber: 1, episodeCount: 4, watched: false }],
  ];
  for (const [act, body] of actions) {
    const progress = api.reads("/api/episodes");
    const tracking = api.reads("/api/episodes/tracking");
    await act();
    await expect.poll(() => api.reads("/api/episodes")).toBeGreaterThan(progress);
    await expect.poll(() => api.reads("/api/episodes/tracking")).toBeGreaterThan(tracking);
    expect(api.writes("/api/episodes").at(-1)!.body).toEqual({ tmdbId: ID, ...body });
  }
});

test("an offline write keeps the previous state and reports where it was made", async ({ page }) => {
  const api = await stub(page);
  await open(page);
  api.state.fail = true;

  await page.getByRole("button", { name: "Припинити дивитися" }).click();
  await expect(page.locator(".tracking-status").getByRole("alert")).toHaveText("Не вдалося зберегти. Спробуй ще раз.");
  await expect(page.locator(".tracking-status")).toContainText("Дивлюся зараз · Сезон 2 · Серія 3");

  await season(page, 2).click();
  await page.getByRole("button", { name: "Зробити поточною: сезон 2, серія 4" }).click();
  await expect(page.locator(".episode-tracker article").getByRole("alert")).toHaveText("Не вдалося зберегти");
  await expect(season(page, 2)).toContainText("Зараз тут: серія 3");
});

test("the control on the still changes no card height and stays clear of the check", async ({ page }) => {
  const api = await stub(page);
  await open(page);
  await season(page, 2).click();
  const cards = page.locator(".episode-tracker details[open] article");
  await expect(cards).toHaveCount(4);
  // The entry animation moves cards while they are measured.
  await cards.evaluateAll((els) => Promise.all(els.flatMap((el) => el.getAnimations()).map((a) => a.finished)));
  const heights = () => cards.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  const before = await heights();
  expect(new Set(before).size).toBe(1);
  // A card is its still, its meta and its border: the control takes no room of its own.
  const extra = await cards.evaluateAll((els) => els.map((el) =>
    el.getBoundingClientRect().height -
    el.querySelector(".episode-tracker__still")!.getBoundingClientRect().height -
    el.querySelector(".episode-tracker__meta")!.getBoundingClientRect().height));
  for (const value of extra) expect(value).toBeLessThanOrEqual(2.5);

  const card = cards.nth(3);
  const button = card.getByRole("button", { name: "Зробити поточною: сезон 2, серія 4" });
  const box = (await button.boundingBox())!;
  const still = (await card.locator(".episode-tracker__still").boundingBox())!;
  // The layout box: an unwatched check is drawn scaled down.
  const checkBottom = await card.locator(".episode-tracker__check").evaluate((el: HTMLElement) => el.offsetTop + el.offsetHeight);
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(still.x);
  expect(box.y).toBeGreaterThanOrEqual(still.y);
  expect(box.x + box.width).toBeLessThanOrEqual(still.x + still.width);
  expect(box.y + box.height).toBeLessThanOrEqual(still.y + still.height);
  expect(box.y).toBeGreaterThanOrEqual(still.y + checkBottom);

  api.state.fail = true;
  await button.click();
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(button).toBeVisible();
  expect(await heights()).toEqual(before);
});

test("a signed-out visitor gets no tracking and no tracking requests", async ({ page }) => {
  const api = await stub(page, { auth: false });
  await open(page);
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".tracking-status, .episode-tracker")).toHaveCount(0);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".continue-watching__item")).toHaveCount(0);
  expect(api.calls.filter((c) => /\/api\/episodes\/(tracking|continue)/.test(c.path))).toEqual([]);
});

test("a very long title does not widen the series page on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stub(page, { title: LONG });
  await open(page);
  await season(page, 2).click();
  await expect(page.locator(".tracking-status")).toBeVisible();
  // On phones, .details-main uses display: contents, so measure the visible column box
  // (.details-primary-actions) and verify the document itself does not overflow.
  const widest = await page
    .locator(".details-actions, .tracking-status, .tracking-status *, .episode-tracker, .episode-tracker summary *")
    .evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().right)));
  const column = await page.locator(".details-primary-actions").evaluate((el) => el.getBoundingClientRect().right);
  const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(pageWidth).toBeLessThanOrEqual(390);
  expect(column).toBeLessThanOrEqual(390);
  expect(widest).toBeLessThanOrEqual(column + 0.5);
});
