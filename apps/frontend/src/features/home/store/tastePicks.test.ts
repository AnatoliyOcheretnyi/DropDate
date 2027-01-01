import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimTasteTransfer,
  clearTastePicks,
  markTasteMoved,
  readTastePicks,
  syncTastePicks,
  TASTE_PICKS_KEY,
  toggleTastePick,
  useTastePicks,
} from "./tastePicks";

const DAY = 24 * 60 * 60 * 1000;
const film = (tmdbId: number) => ({
  tmdbId,
  mediaType: "movie" as const,
  title: `Фільм ${tmdbId}`,
});
const ids = () => readTastePicks().map((item) => item.tmdbId);
const stored = () =>
  JSON.parse(localStorage.getItem(TASTE_PICKS_KEY) ?? "null");

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  useTastePicks.setState({
    items: [],
    transfer: undefined,
    storageUnavailable: false,
    isRead: false,
  });
});

describe("taste picks", () => {
  it("takes three at most and gives one back", () => {
    [1, 2, 3, 4].forEach((id) => toggleTastePick(film(id)));
    expect(ids()).toEqual([1, 2, 3]);
    toggleTastePick(film(2));
    expect(ids()).toEqual([1, 3]);
    expect(stored().v).toBe(1);
    clearTastePicks();
    expect(localStorage.getItem(TASTE_PICKS_KEY)).toBeNull();
  });

  it("forgets a pick and a transfer after 90 days", () => {
    const at = Date.now() - 91 * DAY;
    localStorage.setItem(
      TASTE_PICKS_KEY,
      JSON.stringify({
        v: 1,
        items: [
          { ...film(1), at },
          { ...film(2), at: Date.now() - 89 * DAY },
        ],
        transfer: { state: "sent", userId: "u1", at },
      }),
    );
    syncTastePicks();
    expect(ids()).toEqual([2]);
    expect(useTastePicks.getState().transfer).toBeUndefined();
  });

  it.each([
    "{",
    "null",
    '{"v":2,"items":[]}',
    '{"v":1,"items":{}}',
    '{"v":1,"items":[null,{"tmdbId":-1},{"tmdbId":1,"mediaType":"book"}]}',
  ])("reads %s as no choice", (raw) => {
    localStorage.setItem(TASTE_PICKS_KEY, raw);
    expect(ids()).toEqual([]);
  });

  it("does not overwrite what another tab picked", () => {
    toggleTastePick(film(1));
    localStorage.setItem(
      TASTE_PICKS_KEY,
      JSON.stringify({ v: 1, items: [{ ...film(2), at: Date.now() }] }),
    );
    toggleTastePick(film(3));
    expect(ids()).toEqual([2, 3]);
  });

  it("works from memory without storage", () => {
    const refuse = () => {
      throw new Error("denied");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    toggleTastePick(film(1));
    toggleTastePick(film(2));
    expect(ids()).toEqual([1, 2]);
    expect(useTastePicks.getState().storageUnavailable).toBe(true);
  });

  it("marks what was moved and gives the mark to one account", () => {
    toggleTastePick(film(1));
    toggleTastePick(film(2));
    claimTasteTransfer("u1");
    expect(useTastePicks.getState().transfer).toBeUndefined();
    markTasteMoved([readTastePicks()[0]], false);
    expect(ids()).toEqual([2]);
    claimTasteTransfer("u1");
    claimTasteTransfer("u2");
    expect(stored().transfer).toMatchObject({ state: "sent", userId: "u1" });
  });
});
