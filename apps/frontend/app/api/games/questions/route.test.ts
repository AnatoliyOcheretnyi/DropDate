// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPublicCache } from "../../../../src/shared/api/publicCache";
import { GET } from "./route";

vi.mock("server-only", () => ({}));

beforeEach(() => {
  clearPublicCache();
  vi.useFakeTimers({ now: new Date("2027-01-02T12:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ask = (query = "mode=frame&count=1") =>
  GET(new NextRequest(`http://web.test/api/games/questions?${query}`));

const frame = (day: string, items: unknown[] = [{ id: "q_01" }]) => ({
  items,
  meta: { mode: "frame", day },
});

const backendSays = (body: () => unknown, status = 200) => {
  const backend = vi.fn(async (..._args: unknown[]) => Response.json(body(), { status }));
  vi.stubGlobal("fetch", backend);
  return backend;
};

const after = (ms: number) => vi.advanceTimersByTime(ms);
const MINUTE = 60_000;

it("asks the backend once in ten minutes for the frame of the day", async () => {
  const backend = backendSays(() => frame("2027-01-02"));

  await ask();
  after(10 * MINUTE - 1);
  expect(await (await ask("count=1&mode=frame")).json()).toEqual(frame("2027-01-02"));
  expect(backend).toHaveBeenCalledTimes(1);

  after(1);
  await ask();
  expect(backend).toHaveBeenCalledTimes(2);
});

it("drops the frame when the UTC day changes", async () => {
  vi.setSystemTime(new Date("2027-01-02T23:59:00Z"));
  const backend = backendSays(() => frame(new Date().toISOString().slice(0, 10)));

  await ask();
  after(MINUTE - 1);
  await ask();
  expect(backend).toHaveBeenCalledTimes(1);

  after(1);
  expect((await (await ask()).json()).meta.day).toBe("2027-01-03");
  expect(backend).toHaveBeenCalledTimes(2);
});

it("does not keep an answer for a day that is over, or without a day", async () => {
  for (const body of [frame("2027-01-01"), { items: [{}], meta: {} }]) {
    clearPublicCache();
    const backend = backendSays(() => body);
    await ask();
    await ask();
    expect(backend).toHaveBeenCalledTimes(2);
  }
});

it.each<[string, unknown, number]>([
  ["an empty set", frame("2027-01-02", []), 200],
  ["an error", { message: "x" }, 500],
  ["a refusal by the limit", { message: "x" }, 429],
])("does not keep %s", async (_name, body, status) => {
  const backend = backendSays(() => body, status);
  expect((await ask()).status).toBe(status);
  expect((await ask()).status).toBe(status);
  expect(backend).toHaveBeenCalledTimes(2);
});

it("does not keep a failed connection", async () => {
  const backend = vi.fn(async () => {
    throw new TypeError("fetch failed");
  });
  vi.stubGlobal("fetch", backend);
  expect((await ask()).status).toBe(502);
  await ask();
  expect(backend).toHaveBeenCalledTimes(2);
});

it.each(["mode=year&count=5", "mode=poster&count=5&daily=1", "mode=frame&mode=year"])(
  "passes %s on every time",
  async (query) => {
    const backend = backendSays(() => frame("2027-01-02"));
    await ask(query);
    await ask(query);
    expect(backend).toHaveBeenCalledTimes(2);
  },
);

it("keeps different queries apart", async () => {
  const backend = backendSays(() => frame("2027-01-02"));
  await ask("mode=frame&count=1");
  await ask("mode=frame&count=2");
  expect(backend).toHaveBeenCalledTimes(2);
});
