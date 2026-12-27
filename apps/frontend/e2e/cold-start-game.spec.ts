import { expect, test, type Page } from "@playwright/test";

async function backend(page: Page, asleep = true, poll?: Promise<void>) {
  const state = { asleep, health: 0 };
  await page.route(/\/api\//, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/health" && ++state.health > 1) await poll;
    if (state.asleep) return route.fulfill({status:503,json:{}});
    if (path === "/api/auth/refresh") return route.fulfill({status:401,json:{}});
    return route.fulfill({json:{status:"ok",items:[],results:[],movies:[],series:[]}});
  });
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.goto("/changelog");
  return state;
}

test("a warm visit never loads the reel", async ({page})=>{
  const scripts:string[] = [];
  page.on("response",response=>{
    if (response.request().resourceType()==="script")
      scripts.push(response.url());
  });
  const server = await backend(page,false);
  await expect.poll(()=>server.health).toBe(1);
  await expect(page.locator(".coldstart")).toHaveCount(0);
  const game = page.locator(".coldstart").getByRole("button", { name: /Зіграти/ });
  const warm = new Set(scripts);
  server.asleep = true;
  await page.reload();
  await expect(game).toBeVisible();
  const chunks = await page.evaluate(async urls=>{
    const matches:string[] = [];
    for (const url of urls.filter(url => url.startsWith(location.origin + "/_next/"))) {
      const source = await (await fetch(url)).text();
      if (source.includes("dropdate:coldstart-game:best:v1")) matches.push(url);
    }
    return matches;
  },Array.from(new Set(scripts)));
  expect(chunks).toHaveLength(1);
  expect(warm.has(chunks[0])).toBe(false);
  if (process.env.CI) {
    const bytes = await page.evaluate(async url => {
      const source = (await fetch(url)).body!;
      const compressed = source.pipeThrough(new CompressionStream("gzip"));
      return (await new Response(compressed).arrayBuffer()).byteLength;
    }, chunks[0]);
    test.info().annotations.push({ type: "game gzip bytes", description: String(bytes) });
    expect(bytes).toBeLessThanOrEqual(10 * 1024);
  }
});

test("without a take, ready lasts about 900ms",async({page})=>{
  const server = await backend(page);
  const overlay = page.locator(".coldstart");
  await expect(overlay).toBeVisible();
  // Timed inside the page: a locator assertion polls up to a second apart and
  // would start the clock long after the message appeared.
  const lasted = page.evaluate(() => new Promise<number>(resolve => {
    let shown = 0;
    new MutationObserver((_, observer) => {
      const overlay = document.querySelector(".coldstart");
      if (!shown && overlay?.textContent?.includes("Готово")) shown = performance.now();
      if (!overlay) {
        observer.disconnect();
        resolve(shown ? performance.now() - shown : 0);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  }));
  server.asleep = false;
  const ms = await lasted;
  expect(ms).toBeGreaterThan(750);
  expect(ms).toBeLessThan(1300);
});

for (const width of [360,1280]) {
  test(`wake during a take at ${width} keeps the clock, keyboard, score and stage`,async({page})=>{
    await page.setViewportSize({width,height:800});
    await page.addInitScript(()=>{
      const random = Math.random;
      Math.random = () => document.querySelector(".coldstart__stage") ? .5 : random();
    });
    const start = new Date();
    await page.clock.install({time:start});
    let respond!: () => void;
    const poll = new Promise<void>(resolve => { respond = resolve; });
    const server = await backend(page,true,poll);
    await expect.poll(()=>server.health).toBeGreaterThan(1);
    const overlay = page.locator(".coldstart");
    await overlay.getByRole("button", { name: /Зіграти/ }).click();
    const stage = overlay.getByRole("button",{name:"Стрибнути"});
    await expect(stage).toBeFocused();
    await page.clock.pauseAt(new Date(await page.evaluate(()=>Date.now()) + 500));
    const before = await stage.boundingBox();

    await page.evaluate(()=>{
      const status = document.querySelector(".coldstart [role=status]")!;
      const changes:string[] = [];
      new MutationObserver(()=>changes.push(status.textContent || "")).observe(status,{
        childList:true,characterData:true,subtree:true,
      });
      Object.assign(window,{changes});
    });
    await page.keyboard.press("Space");
    await page.clock.runFor(1200);
    server.asleep = false;
    const answered = page.waitForResponse(/\/api\/health$/);
    respond();
    await answered;
    const enter = overlay.getByRole("button", { name: "Перейти на сайт" });
    await expect(enter).toBeVisible({timeout:250});
    await page.clock.runFor(16);
    expect(await stage.boundingBox()).toEqual(before);
    const button = await enter.boundingBox();
    expect(button!.y).toBeGreaterThanOrEqual(before!.y + before!.height);
    await expect(overlay.getByRole("button")).toHaveCount(2);
    await expect(stage).toBeFocused();
    await page.clock.runFor(1184);
    await page.keyboard.press("ArrowUp");
    await page.clock.runFor(600);
    await expect(overlay.getByText(/^Дубль 1 · очки 1/)).toBeVisible();
    await page.clock.runFor(2000);
    await expect(overlay.locator(".coldstart__msg").filter({hasText:/Стоп, знято/})).toBeVisible();
    expect(await page.evaluate(() =>
      (window as Window & { changes?: string[] }).changes?.filter(s => s.includes("відновлено"))
    )).toHaveLength(1);
    await page.clock.resume();
    await enter.click();
    await expect(overlay).toHaveCount(0);
  });
}

test("the three minute limit leaves the game playable until explicit exit", async ({ page }) => {
  await page.clock.install();
  await backend(page);
  const overlay = page.locator(".coldstart");
  await overlay.getByRole("button", { name: /Зіграти/ }).click();
  const stage = overlay.locator("button.coldstart__stage");
  await stage.click();
  await page.clock.fastForward(180_000);
  await expect(overlay.locator(".coldstart__bottom > div")).toHaveText(
    "Сервер поки не відповідає. Спробуй ще раз трохи згодом.",
  );
  await expect(stage).toBeFocused();
  await expect(overlay.getByRole("status")).toContainText(/Перейти на сайт/);
  await page.keyboard.press("Escape");
  await expect(overlay).toHaveCount(0);
});

for (const [width,height] of [[360,740],[390,844],[768,1024],[1280,800],[640,360]]) {
  test(`offline play and reachable buttons at ${width}x${height}`,async({page,context})=>{
    await page.setViewportSize({width,height});
    await backend(page);
    const overlay = page.locator(".coldstart");
    await overlay.getByRole("button", { name: /Зіграти/ }).click();
    await overlay.getByRole("button", { name: "Без поспіху" }).click();
    await context.setOffline(true);
    await expect(overlay.locator(".coldstart__timer").filter({hasText:/Немає мережі/})).toBeVisible();
    await overlay.getByRole("button", { name: "Стрибок через кадр" }).click();
    await expect(overlay.getByText(/^Кадр (0|2) з 20 ·/)).toBeVisible();
    expect(await overlay.evaluate(node=>node.scrollWidth <= node.clientWidth)).toBe(true);
    for (const button of await overlay.getByRole("button").all()) {
      await button.scrollIntoViewIfNeeded();
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await button.click({trial:true});
    }
  });
}

test("a login started before the sleep finishes once while the take goes on", async ({ page }) => {
  let asleep = false;
  let logins = 0;
  await page.route(/\/api\//, async route => {
    const path = new URL(route.request().url()).pathname;
    if (asleep) return route.fulfill({status:503,json:{}});
    if (path === "/api/auth/refresh") return route.fulfill({status:401,json:{}});
    if (path === "/api/auth/login") {
      logins++;
      return route.fulfill({json:{accessToken:"token",user:{id:"u1",email:"viewer@example.com",username:"viewer"}}});
    }
    return route.fulfill({json:{status:"ok",items:[],results:[],movies:[],series:[]}});
  });
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.clock.install();
  await page.goto("/changelog");
  await page.getByRole("button",{name:"Увійти"}).locator("visible=true").first().click();
  const card = page.locator(".auth-card");
  await card.locator('input[type="email"]').fill("viewer@example.com");
  await card.locator('input[type="password"]').fill("test-password-1");
  await page.clock.fastForward(16 * 60_000);
  asleep = true;
  await card.locator('input[type="password"]').press("Enter");
  const overlay = page.locator(".coldstart");
  await overlay.getByRole("button",{name:/Зіграти/}).click();
  const stage = overlay.getByRole("button",{name:"Стрибнути"});
  await stage.click();
  // A tap on the strip must not reach the dialog underneath and close it.
  await expect(card).toBeVisible();
  expect(logins).toBe(0);
  asleep = false;
  await page.clock.runFor(5000);
  await expect.poll(()=>logins).toBe(1);
  await expect(card).toHaveCount(0);
  await expect(overlay.getByRole("button",{name:"Перейти на сайт"})).toBeVisible();
  await expect(stage).toBeVisible();
  expect(logins).toBe(1);
});

test("a loaded reel keeps running with the network off", async ({ page, context }) => {
  await backend(page);
  const overlay = page.locator(".coldstart");
  await overlay.getByRole("button",{name:/Зіграти/}).click();
  await context.setOffline(true);
  const stage = overlay.getByRole("button",{name:"Стрибнути"});
  await stage.click();
  const frame = () => overlay.locator("canvas").evaluate((c:HTMLCanvasElement)=>c.toDataURL());
  const first = await frame();
  await expect.poll(frame).not.toBe(first);
  const crash = overlay.locator(".coldstart__msg").filter({hasText:/Стоп, знято/});
  await expect(crash).toBeVisible({timeout:15000});
  await page.waitForTimeout(600);
  await stage.click();
  await expect(overlay.getByText(/^Дубль 2/)).toBeVisible();
});

test("reduced motion: nothing moves until a press", async ({ page }) => {
  await backend(page);
  await page.emulateMedia({reducedMotion:"reduce"});
  const overlay = page.locator(".coldstart");
  await overlay.getByRole("button",{name:/Зіграти/}).click();
  await expect(overlay.getByRole("button",{name:"Крок"})).toBeFocused();
  const frame = () => overlay.locator("canvas").evaluate((c:HTMLCanvasElement)=>c.toDataURL());
  const first = await frame();
  await page.waitForTimeout(1500);
  expect(await frame()).toBe(first);
  expect(await overlay.evaluate(node=>node.getAnimations({subtree:true})
    .filter(a=>a.playState==="running").length)).toBe(0);
  await overlay.getByRole("button",{name:"Стрибок через кадр"}).click();
  await overlay.getByRole("button",{name:"Крок"}).click();
  // Two different moves cannot both be refused; two windows may look alike.
  await expect(overlay.getByText(/^Кадр [1-9]\d* з 20 ·/)).toBeVisible();
});

test("the calm reel can be finished with the keyboard alone", async ({ page }) => {
  await backend(page);
  await page.emulateMedia({reducedMotion:"reduce"});
  const overlay = page.locator(".coldstart");
  await expect(overlay.getByRole("button",{name:/Зіграти/})).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(overlay.getByRole("button",{name:"Крок"})).toBeFocused();
  const replay = overlay.getByRole("button",{name:"Ще дубль"});
  // A step is refused on a clapper, so follow it with a jump each time.
  for (let i = 0; i < 20 && !(await replay.count()); i++) {
    await page.keyboard.press("Enter");
    if (await replay.count()) break;
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    if (await replay.count()) break;
    await page.keyboard.press("Shift+Tab");
  }
  await expect(replay).toBeFocused();
  await expect(overlay.getByRole("status")).toContainText("Кадр 20 з 20");
});

for (const [width,height] of [[360,740],[390,844],[768,1024],[1280,800],[640,360]]) {
  test(`the ready message keeps the strip in place at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({width,height});
    const server = await backend(page);
    const overlay = page.locator(".coldstart");
    await overlay.getByRole("button",{name:/Зіграти/}).click();
    await overlay.locator("button.coldstart__stage").click();
    const stage = overlay.locator(".coldstart__stage");
    const before = await stage.boundingBox();
    server.asleep = false;
    const exit = overlay.getByRole("button",{name:"Перейти на сайт"});
    await expect(exit).toBeVisible({timeout:15000});
    expect(await stage.boundingBox()).toEqual(before);
    expect(await overlay.evaluate(node=>node.scrollWidth <= node.clientWidth)).toBe(true);
    expect((await exit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await exit.click();
    await expect(overlay).toHaveCount(0);
  });
}

test("a connection lost during a take leaves a way out without the keyboard", async ({ page, context }) => {
  const server = await backend(page);
  const overlay = page.locator(".coldstart");
  await overlay.getByRole("button", { name: /Зіграти/ }).click();
  const stage = overlay.getByRole("button", { name: "Стрибнути" });
  await stage.click();
  await context.setOffline(true);
  const exit = overlay.getByRole("button", { name: "Перейти на сайт" });
  await expect(exit).toBeVisible();
  await expect(stage).toBeVisible();
  // The network is back and the server answers: the take still stands.
  server.asleep = false;
  await context.setOffline(false);
  await expect(overlay.getByText("З’єднання відновлено, можна користуватися сервісом далі.", { exact: true })).toBeVisible();
  await expect(stage).toBeVisible();
  await exit.click();
  await expect(overlay).toHaveCount(0);
});

test("a swipe over the strip scrolls to the buttons and starts nothing", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "needs a touch screen");
  await page.setViewportSize({ width: 640, height: 360 });
  await backend(page);
  const overlay = page.locator(".coldstart");
  await overlay.getByRole("button", { name: /Зіграти/ }).tap();
  const stage = overlay.getByRole("button", { name: "Стрибнути" });
  const box = (await stage.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 12; i++)
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - i * 10 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(() => overlay.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(overlay.getByText(/^Натисни на смугу/)).toBeVisible();
  await overlay.getByRole("button", { name: "Пропустити гру" }).tap();
  await expect(overlay.getByRole("button", { name: /Зіграти/ })).toBeVisible();
});
