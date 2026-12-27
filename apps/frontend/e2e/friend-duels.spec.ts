import { expect, test, type Page } from "@playwright/test";

// Friend duels against a stubbed API with a little state: invented data, no backend.
type Duel = {
  id: string; creatorId: string; opponentId: string; gameId: string; seed: number;
  creatorScore?: number; opponentScore?: number;
};
const ME = "stub-user";

async function stub(page: Page, duels: Duel[] = []) {
  const state = {
    duels,
    guest: false,
    friends: [{ id: "f1", user: { id: "anna", username: "anna", email: "a@example.com" } }] as unknown[],
    listStatus: 200,
    listDelay: 0,
    postStatus: [] as number[],
    posts: [] as { challengeId?: string; score?: number; opponentId?: string }[],
    questionUrls: [] as string[],
  };
  await page.route(/image\.tmdb\.org/, (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    let json: unknown = { items: [], results: [], movies: [], series: [], anime: [] };
    if (url.pathname === "/api/auth/refresh") {
      if (state.guest) return route.fulfill({ status: 401, json: {} });
      json = { accessToken: "stub", expiresAt: "2099-01-01T00:00:00Z", user: { id: ME, username: "viewer", email: "viewer@example.com" } };
    } else if (url.pathname === "/api/friends") json = { friends: state.friends, incoming: [], outgoing: [] };
    else if (url.pathname === "/api/games/challenges" && method === "POST") {
      const body = route.request().postDataJSON();
      state.posts.push(body);
      const status = state.postStatus.shift() ?? 200;
      if (status !== 200) return route.fulfill({ status, json: {} });
      if (body.opponentId) {
        state.duels.unshift({ id: "new", creatorId: ME, opponentId: body.opponentId, gameId: body.gameId, seed: 5 });
        json = { id: "new", seed: 5 };
      } else {
        const duel = state.duels.find((item) => item.id === body.challengeId)!;
        duel[duel.creatorId === ME ? "creatorScore" : "opponentScore"] = body.score;
        json = { status: "submitted" };
      }
    } else if (url.pathname === "/api/games/challenges") {
      if (state.listDelay) await new Promise((done) => setTimeout(done, state.listDelay));
      if (state.listStatus !== 200) return route.fulfill({ status: state.listStatus, json: {} });
      json = { items: state.duels };
    } else if (url.pathname === "/api/games/questions") {
      state.questionUrls.push(url.search);
      json = { items: Array.from({ length: 10 }, (_, i) => ({
        id: `q${i}`, mode: url.searchParams.get("mode"), prompt: "", answer: "left",
        left: { tmdbId: i * 2 + 1, mediaType: "movie", title: `Лівий ${i + 1}`, year: 2001, releaseDate: "2001-01-01", rating: 8, posterUrl: "" },
        right: { tmdbId: i * 2 + 2, mediaType: "movie", title: `Правий ${i + 1}`, year: 2002, releaseDate: "2002-01-01", rating: 7, posterUrl: "" },
      })) };
    } else if (url.pathname === "/api/taste/onboarding") json = { completed: true, stage: "completed" };
    else if (url.pathname === "/api/notifications")
      json = { unreadCount: 1, items: [{ id: "n1", tmdbId: 0, mediaType: "social", title: "Тебе викликали", eventType: "game_challenge", eventKey: "k", createdAt: "2026-01-01T00:00:00Z" }] };
    await route.fulfill({ json });
  });
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { status: "ok" } }),
  );
  return state;
}

const block = (page: Page) => page.locator("#duels");
const rows = (page: Page) => block(page).getByRole("listitem");
const play = (page: Page) => block(page).getByRole("button", { name: /Зіграти/ });

/** Ten answers: the left card is right, so `correct` of them go left. */
async function playRound(page: Page, correct: number) {
  for (let i = 1; i <= 10; i += 1) {
    await page.getByRole("button", { name: `${i <= correct ? "Лівий" : "Правий"} ${i}`, exact: true }).click();
    await page.getByRole("button", { name: i === 10 ? "Підсумок" : "Далі" }).click();
  }
}

const mine = (id: string, extra: Partial<Duel> = {}): Duel =>
  ({ id, creatorId: "anna", opponentId: ME, gameId: "rating", seed: 77, ...extra });

test("a duel goes from my turn to a visible winner", async ({ page }) => {
  const state = await stub(page, [mine("c1"), mine("c2", { creatorId: "gone", creatorScore: 0, opponentScore: 0 })]);
  state.postStatus = [500, 500];
  await page.goto("/games");
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(0)).toContainText("@anna");
  await expect(rows(page).nth(0)).toContainText("Твій хід");
  await expect(rows(page).nth(1)).toContainText("друг");
  await expect(rows(page).nth(1)).toContainText("Нічия");
  await expect(play(page)).toHaveCount(1);
  await page.evaluate(() => ((window as unknown as { marked: boolean }).marked = true));

  await play(page).click();
  await expect(page).toHaveURL(/\/games\/battle\?mode=rating&challenge=c1&seed=77$/);
  await playRound(page, 7);
  const retry = page.getByRole("button", { name: "Надіслати ще раз" });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("button", { name: "Зіграти ще" })).toHaveCount(0);
  expect(state.posts).toEqual([{ challengeId: "c1", score: 7 }]);
  await retry.click();
  await expect.poll(() => state.posts.length).toBe(2);
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByText("Рахунок надіслано.")).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(state.posts).toEqual(Array(3).fill({ challengeId: "c1", score: 7 }));
  expect(state.questionUrls).toHaveLength(1);
  expect(state.questionUrls[0]).toContain("seed=77");

  await page.getByRole("button", { name: "До дуелей" }).click();
  await expect(page).toHaveURL(/\/games#duels$/);
  await expect(block(page)).toBeInViewport();
  await expect(rows(page).nth(0)).toContainText("Чекаємо на друга");
  await expect(rows(page).nth(0)).toContainText("7/10");
  await expect(play(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { marked?: boolean }).marked)).toBe(true);

  // Back to the round: it must not start or send again.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Цей раунд уже зіграно" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Цей раунд уже зіграно" })).toBeVisible();
  expect(state.posts).toHaveLength(3);
  expect(state.questionUrls).toHaveLength(1);

  // The friend plays meanwhile; the next visit shows it.
  state.duels[0].creatorScore = 9;
  await page.getByRole("button", { name: "До дуелей" }).click();
  await expect(rows(page).nth(0)).toContainText("Переміг(-ла) @anna");
  state.duels[0].creatorScore = 3;
  await page.reload();
  await expect(rows(page).nth(0)).toContainText("Ти переміг(-ла)");
});

test("a new duel appears as my turn and plays after a reload", async ({ page }) => {
  const state = await stub(page);
  await page.goto("/games");
  await expect(block(page)).toContainText("Дуелей ще немає — створи першу.");
  await block(page).getByRole("button", { name: /@anna/ }).click();
  await block(page).getByRole("button", { name: "Створити виклик →" }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.reload();
  await play(page).click();
  await expect(page.getByRole("button", { name: "Лівий 1", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Лівий 1", exact: true })).toBeVisible();
  expect(state.posts).toHaveLength(1);
});

test("loading, error and retry are not an empty list", async ({ page }) => {
  const state = await stub(page);
  state.friends = [];
  state.listDelay = 1500;
  state.listStatus = 500;
  await page.goto("/games");
  await expect(block(page)).toContainText("Завантажуємо дуелі…");
  await expect(block(page)).not.toContainText("Дуелей ще немає");
  const retry = block(page).getByRole("button", { name: "Спробувати ще раз" });
  await expect(retry).toBeVisible({ timeout: 15_000 });
  await expect(block(page)).not.toContainText("Дуелей ще немає");
  state.listStatus = 200;
  state.listDelay = 0;
  await retry.click();
  await expect(block(page)).toContainText("Дуелей ще немає — створи першу.");

  state.listStatus = 500;
  await page.goto("/games/battle?mode=rating&challenge=c1&seed=1");
  await expect(page.getByRole("heading", { name: "Не вдалося перевірити дуель" })).toBeVisible({ timeout: 15_000 });
  state.listStatus = 200;
  state.duels = [mine("c1")];
  await page.getByRole("button", { name: "Спробувати ще раз" }).click();
  await expect(page.getByRole("button", { name: "Лівий 1", exact: true })).toBeVisible();
  await page.goto("/games/battle?mode=rating&challenge=someone-else&seed=1");
  await expect(page.getByRole("heading", { name: "Дуель не знайдено" })).toBeVisible();
  expect(state.posts).toHaveLength(0);
  expect(state.questionUrls).toHaveLength(1);
});

test("a guest is asked to sign in", async ({ page }) => {
  const state = await stub(page, [mine("c1")]);
  state.guest = true;
  await page.goto("/games/battle?mode=rating&challenge=c1&seed=77");
  await expect(page.getByRole("heading", { name: "Увійди, щоб зіграти дуель" })).toBeVisible();
  await page.goto("/games");
  await expect(block(page)).toHaveCount(0);
  expect(state.questionUrls).toHaveLength(0);
});

for (const from of ["/games", "/friends"]) {
  test(`a challenge notification opens the duels from ${from}`, async ({ page }) => {
    const state = await stub(page, [mine("c1", { creatorScore: 4 })]);
    await page.goto(from);
    if (from === "/games") await expect(rows(page)).toHaveCount(1);
    state.duels.unshift(mine("c2"));
    // On a phone the tab bar lies over the header bell (older defect), so send the click to the bell itself.
    await page.getByRole("button", { name: "Сповіщення" }).dispatchEvent("click");
    await page.locator(".notification-item").first().click();
    await expect(page).toHaveURL(/\/games#duels$/);
    await expect(rows(page)).toHaveCount(2);
    await expect(block(page)).toBeInViewport();
  });
}

for (const [query, answers] of [["format=rounds", 10], ["daily=1", 10], ["format=survival", 3]] as const) {
  test(`a solo round (${query}) still offers a replay and sends nothing`, async ({ page }) => {
    const state = await stub(page);
    await page.goto(`/games/battle?mode=rating&${query}`);
    for (let i = 1; i <= answers; i += 1) {
      // Survival ends after three wrong answers; the other modes after ten questions.
      await page.getByRole("button", { name: `${answers === 3 ? "Правий" : "Лівий"} ${i}`, exact: true }).click();
      await page.getByRole("button", { name: i === answers ? "Підсумок" : "Далі" }).click();
    }
    await expect(page.getByRole("button", { name: "Зіграти ще" })).toBeVisible();
    await expect(page.getByRole("button", { name: "До дуелей" })).toHaveCount(0);
    expect(state.posts).toHaveLength(0);
  });
}
