import { afterEach, expect, it, vi } from "vitest";
import { premiereRange } from "../api/premieres";
import { parseLocalDay, toDateKey } from "./localDay";

afterEach(() => vi.unstubAllEnvs());

it.each(["America/Los_Angeles", "Pacific/Kiritimati", "Europe/Kyiv"])(
  "keeps the written day in %s",
  (zone) => {
    vi.stubEnv("TZ", zone);
    for (const value of ["2027-01-15", "2027-01-15T00:00:00Z"]) {
      expect(toDateKey(parseLocalDay(value)!)).toBe("2027-01-15");
    }
  },
);

it("has no day for a missing or impossible date", () => {
  for (const value of [undefined, "", "soon", "2027-02-30"]) {
    expect(parseLocalDay(value)).toBeNull();
  }
});

it("asks only for what the server answers", () => {
  const today = new Date(2027, 0, 15);
  const day = (y: number, m: number, d: number) => new Date(y, m, d);

  expect(premiereRange(day(2027, 0, 1), day(2027, 0, 31), today)).toEqual({
    from: "2027-01-01",
    to: "2027-01-31",
    clipped: false,
  });
  expect(premiereRange(day(2026, 10, 1), day(2026, 10, 30), today)).toEqual({
    from: "2026-11-17",
    to: "2026-11-30",
    clipped: true,
  });
  expect(premiereRange(day(2026, 9, 1), day(2026, 9, 31), today)).toBeNull();
  expect(premiereRange(day(2028, 1, 1), day(2028, 1, 29), today)).toBeNull();
});
