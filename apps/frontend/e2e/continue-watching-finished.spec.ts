import { expect, test, type Page } from "@playwright/test";

// A finished series on home against a stubbed API with a little state: invented data, no backend.
const ID = 900001;
const TITLE = "Тиха гавань";

const card = (tmdbId: number, title: string, extra: Record<string, unknown> = {}) => ({
  tmdbId, title, posterUrl: "", seasonNumber: 1, episodeNumber: 8, watchedCount: 7, episodeCount: 8,
  availability: "aired", ...extra,
});
const done = card(ID, TITLE, { finished: true, availability: undefined, watchedCount: 8 });

async function stub(page: Page, options: { finished?: boolean } = {}) {
  const state = { finished: options.finished ?? true, lists: ["watchlist"], failSave: false, saves: 0 };
  await page.route(/image\.tmdb\.org/, (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const method = route.request().method();
    let json: unknown = { items: [], results: [], movies: [], series: [], anime: [] };
    if (pathname === "/api/auth/refresh")
      json = { accessToken: "stub", expiresAt: "2099-01-01T00:00:00Z", user: { id: "stub-user", username: "viewer", email: "viewer@example.com" } };
    else if (pathname === "/api/episodes/continue") {
      const hidden = state.lists.includes("watched");
      const series = state.finished ? (hidden ? [] : [done]) : [card(ID, TITLE)];
      json = { items: [card(2, "Північний вітер", { episodeNumber: 3, watchedCount: 2 }), ...series] };
    } else if (pathname === "/api/episodes" && method === "POST") {
      state.finished = true;
      json = {};
    } else if (pathname === "/api/details")
      json = { details: {
        id: ID, mediaType: "tv", title: TITLE, overview: "Вигадана історія.", status: "Ended",
        firstAirDate: "2023-03-10", voteAverage: 8, voteCount: 10, genres: ["Драма"], seasonCount: 1, episodeCount: 8,
        seasons: [{ seasonNumber: 1, name: "Сезон 1", episodeCount: 8, airDate: "2024-04-05" }], cast: [],
      } };
    else if (pathname.startsWith("/api/saved")) {
      if (method !== "GET") {
        state.saves++;
        if (state.failSave) return route.fulfill({ status: 500, json: {} });
        const removed = searchParams.get("listType");
        state.lists = method === "DELETE"
          ? state.lists.filter((list) => list !== removed)
          : [route.request().postDataJSON().listType];
        json = {};
      } else
        json = { items: [{ id: String(ID), tmdbId: ID, mediaType: "tv", type: "series", title: TITLE, source: "tmdb", status: "released", nextRelease: "", listTypes: state.lists }] };
    } else if (pathname === "/api/taste/onboarding") json = { completed: true, stage: "completed" };
    else if (pathname === "/api/notifications") json = { items: [], unreadCount: 0 };
    await route.fulfill({ json });
  });
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { status: "ok" } }),
  );
  return state;
}

const finishedCard = (page: Page) => page.locator(`.continue-watching__item[data-series="${ID}"]`);
const watched = (page: Page) => page.locator('.list-status[data-list="watched"]').first();
// Client navigation in both layouts: the phone's tab bar covers the header link.
async function home(page: Page) {
  const tabs = page.getByRole("navigation", { name: "Мобільна навігація" });
  if (await tabs.isVisible()) await tabs.getByRole("button", { name: "Головна" }).click();
  else await page.locator("a.header-brand").click();
}

/** Fails the test if the document was loaded again after this call. */
async function markDocument(page: Page) {
  await page.evaluate(() => ((window as unknown as { sameDocument: boolean }).sameDocument = true));
}
const sameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument === true);

test("the last mark leaves a finished card, and a status on the series page removes it", async ({ page }) => {
  await stub(page, { finished: false });
  await page.goto("/");
  await markDocument(page);
  await page.getByRole("button", { name: `Позначити переглянутою: ${TITLE}, сезон 1, серія 8` }).click();
  await expect(finishedCard(page)).toContainText("Серіал завершено");
  await expect(page.getByText(`${TITLE}: серіал переглянуто повністю`)).toBeAttached();
  await expect(finishedCard(page).locator(".continue-watching__card")).toBeFocused();

  await finishedCard(page).locator(".continue-watching__done").click();
  await expect(page).toHaveURL(new RegExp(`/title/tv/${ID}`));
  await watched(page).click();
  await expect(watched(page)).toHaveAttribute("aria-pressed", "true");
  await home(page);
  await expect(page.locator(".continue-watching__item")).toHaveCount(1);
  await expect(finishedCard(page)).toHaveCount(0);
  expect(await sameDocument(page)).toBe(true);
});

test("a status set on home removes the card in place, and a failed save keeps it", async ({ page }) => {
  const state = await stub(page);
  state.failSave = true;
  await page.goto("/");
  await markDocument(page);
  await finishedCard(page).getByRole("button", { name: `Опис: ${TITLE}` }).click();
  // Wait for the saved list: only then is it known that this is a move out of it.
  await expect(page.locator('.list-status[data-list="watchlist"]').first()).toHaveAttribute("aria-pressed", "true");
  await watched(page).click();
  await expect.poll(() => state.saves).toBe(1);
  await expect(page.getByLabel("Стан збереження")).toContainText("Не збережено");

  state.failSave = false;
  // After the failed write the button goes back to what the server has.
  await expect(watched(page)).toHaveAttribute("aria-pressed", "false");
  await expect(finishedCard(page)).toHaveCount(1);
  // The old list is not left when the add has failed: no removal was sent.
  expect(state.saves).toBe(1);
  await watched(page).click();
  await expect(finishedCard(page)).toHaveCount(0);
  expect(await sameDocument(page)).toBe(true);
});

test("a status set in saved removes the card on the way back", async ({ page }) => {
  await stub(page);
  await page.goto("/");
  await expect(finishedCard(page)).toHaveCount(1);
  await markDocument(page);
  await page.getByRole("link", { name: "Уся історія" }).click();
  await page.getByRole("button", { name: `Опис: ${TITLE}` }).first().click();
  await watched(page).click();
  await expect(watched(page)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await home(page);
  await expect(page.locator(".continue-watching__item")).toHaveCount(1);
  expect(await sameDocument(page)).toBe(true);
});

test("a status set elsewhere is seen when the window gets focus again", async ({ page }) => {
  const state = await stub(page);
  await page.goto("/");
  await expect(finishedCard(page)).toHaveCount(1);
  state.lists = ["watched"];
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(finishedCard(page)).toHaveCount(0);
});

test("a status set in a second visible window is seen on focus alone", async ({ page }) => {
  const state = await stub(page);
  await page.goto("/");
  await markDocument(page);
  await expect(finishedCard(page)).toHaveCount(1);
  state.lists = ["watched"];
  // Focus right after a request is ignored, so let the first load become old.
  await page.waitForTimeout(1_200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(finishedCard(page)).toHaveCount(0);
  expect(await sameDocument(page)).toBe(true);
});
