import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyGuess,
  emptyStats,
  hints,
  newRound,
  nextGameAt,
  score,
  shareText,
  utcDay,
  visibleStreak,
  type FrameCard,
  type FrameState,
} from "./frameRules";
import { FRAME_KEY, mergeFrameState, readFrameState, writeFrameState } from "./store/frameStore";

const card: FrameCard = {
  tmdbId: 7,
  mediaType: "movie",
  title: "«Амелі»",
  year: "2001",
  releaseDate: "2001-04-25",
  backdropUrl: "https://image.tmdb.org/t/p/w780/abc.jpg",
  genres: ["Комедія", "Мелодрама"],
};
const start = (day = "2027-01-01", stats = emptyStats()): FrameState => ({
  round: newRound(day, card),
  stats,
});
const miss = (id: number) => ({ tmdbId: 100 + id, title: `Інший ${id}` });
const hit = { tmdbId: 7, title: card.title };
const misses = (state: FrameState, count: number) =>
  Array.from({ length: count }, (_, i) => miss(i)).reduce(applyGuess, state);

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("frame rules", () => {
  it("opens the year, then the genre, then the first letter", () => {
    const shown = [1, 2, 3, 4, 5].map((n) => hints(misses(start(), n).round!));
    expect(shown.map((h) => h.length)).toEqual([0, 0, 1, 2, 3]);
    expect(shown[4]).toEqual(["Рік: 2001", "Жанр: Комедія", "Назва починається на «А»"]);
  });

  it("counts a win, and six misses as a loss", () => {
    const won = applyGuess(misses(start(), 2), hit);
    expect(won.round!.status).toBe("won");
    expect(score(won.round!)).toBe("3/6");
    expect(won.stats.distribution).toEqual([0, 0, 1, 0, 0, 0, 0]);
    const lost = misses(start(), 6);
    expect(lost.round!.status).toBe("lost");
    expect(lost.stats).toMatchObject({ currentStreak: 1, distribution: [0, 0, 0, 0, 0, 0, 1] });
    expect(applyGuess(lost, hit)).toBe(lost);
  });

  it("does not spend an attempt on a repeated film", () => {
    const once = applyGuess(start(), miss(1));
    expect(applyGuess(once, miss(1))).toBe(once);
  });

  it("keeps the streak over consecutive days, breaks it after a gap and counts a day once", () => {
    const first = applyGuess(start("2027-01-01"), hit).stats;
    const second = applyGuess(start("2027-01-02", first), hit).stats;
    expect(second).toMatchObject({ currentStreak: 2, bestStreak: 2 });
    expect(applyGuess(start("2027-01-02", second), hit).stats).toBe(second);
    const later = applyGuess(start("2027-01-05", second), hit).stats;
    expect(later).toMatchObject({ currentStreak: 1, bestStreak: 2 });
    expect(visibleStreak(second, "2027-01-03")).toBe(2);
    expect(visibleStreak(second, "2027-01-04")).toBe(0);
  });

  it("changes the day at 00:00 UTC whatever the local zone is", () => {
    const zone = process.env.TZ;
    for (const tz of ["Pacific/Kiritimati", "America/Los_Angeles"]) {
      process.env.TZ = tz;
      expect(utcDay(Date.parse("2027-01-01T23:59:59Z"))).toBe("2027-01-01");
      expect(utcDay(Date.parse("2027-01-02T00:00:00Z"))).toBe("2027-01-02");
      expect(nextGameAt("2027-01-01")).toBe(Date.parse("2027-01-02T00:00:00Z"));
      expect(shareText(applyGuess(start(), hit).round!, "https://x")).toContain("1 січня");
    }
    process.env.TZ = zone;
  });

  it("shares squares and a link without the title", () => {
    const text = shareText(applyGuess(misses(start(), 2), hit).round!, "https://dropdate.test");
    expect(text).toBe("DropDate · Кадр дня · 1 січня · 3/6\n🟥🟥🟩\nhttps://dropdate.test/games/frame");
    expect(text).not.toContain("Амелі");
  });
});

describe("frame storage", () => {
  it("survives a reload", () => {
    const state = misses(start(), 2);
    writeFrameState(state);
    expect(readFrameState()).toEqual(state);
  });

  it.each(["{", "null", '{"version":2}', '{"version":1,"round":{"day":"x"},"stats":{}}'])(
    "reads damaged data %s as empty",
    (raw) => {
      localStorage.setItem(FRAME_KEY, raw);
      expect(readFrameState()).toEqual({ round: null, stats: emptyStats() });
    },
  );

  it("does not throw when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(() => writeFrameState(start())).not.toThrow();
    expect(readFrameState().round).toBeNull();
  });

  it("takes the further round of another tab", () => {
    const mine = misses(start(), 1);
    const other = applyGuess(mine, hit);
    expect(mergeFrameState(mine, other)).toEqual(other);
    expect(mergeFrameState(other, mine)).toEqual(other);
  });
});
