import { expect, test } from "@playwright/test";

// The title page against a stubbed API: invented data, no backend.
const ID = 900002;

test("a recommendation sent to a sleeping server keeps the dialog and goes once", async ({
  page,
}, testInfo) => {
  const state = { asleep: false, sent: [] as Array<Record<string, unknown>> };
  await page.route(/image\.tmdb\.org/, (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (state.asleep) {
      return route.fulfill({ status: 503, json: { message: "asleep" } });
    }
    let json: unknown = { items: [], results: [], movies: [], series: [] };
    if (path === "/api/auth/refresh") {
      json = {
        accessToken: "stub",
        user: { id: "u1", username: "viewer", email: "viewer@example.com" },
      };
    } else if (path === "/api/details") {
      json = {
        details: {
          id: ID, mediaType: "movie", title: "Тиха гавань", overview: "Вигадана історія.",
          voteAverage: 8, voteCount: 10, genres: ["Драма"], cast: [],
        },
      };
    } else if (path === "/api/friends") {
      json = {
        friends: [{ id: "f1", status: "accepted", createdAt: "", savedTitles: 0, mutualTitles: 0, user: { id: "u2", username: "anna", email: "" } }],
        incoming: [],
        outgoing: [],
      };
    } else if (path === "/api/social/recommendations") {
      state.sent.push(route.request().postDataJSON());
    } else if (path === "/api/health") {
      json = { status: "ok" };
    }
    await route.fulfill({ json });
  });

  await page.clock.install();
  await page.goto(`/title/movie/${ID}`);
  await page.locator(".recommend-friend-trigger").click();
  const dialog = page.locator(".recommend-dialog__card");
  await dialog.locator("select").selectOption("u2");
  await dialog.locator("textarea").fill("Подивись обов’язково");

  state.asleep = true;
  await page.clock.fastForward("11:00");
  const submit = dialog.locator("footer button").last();
  const box = (await submit.boundingBox())!;
  await submit.click();
  await page.clock.runFor(5000);

  const overlay = page.locator(".coldstart");
  await expect(overlay).toBeVisible();
  expect(
    await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest(".coldstart"),
      [box.x + box.width / 2, box.y + box.height / 2],
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("overlay.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("select")).toHaveValue("u2");
  await expect(dialog.locator("textarea")).toHaveValue("Подивись обов’язково");
  expect(state.sent).toHaveLength(0);

  state.asleep = false;
  await page.clock.runFor(10_000);
  await expect(overlay).toHaveCount(0);
  await expect.poll(() => state.sent.length).toBe(1);
  expect(state.sent[0]).toMatchObject({ recipientId: "u2", message: "Подивись обов’язково" });
});
