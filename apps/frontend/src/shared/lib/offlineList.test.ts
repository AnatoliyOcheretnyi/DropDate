import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedRelease } from "../types/releases";
import {
  clearOfflineList,
  OFFLINE_LIST_EVENT,
  OFFLINE_LIST_KEY,
  offlinePosterUrls,
  readOfflineList,
  setOfflineOwner,
  writeOfflineList,
} from "./offlineList";

const GUEST_KEY = "dropdate:guest-saves:v1";
const deleteCache = vi.fn(async () => true);
const heard = vi.fn();

const saved = (
  title: string,
  nextRelease = "",
  extra: Partial<SavedRelease> = {},
): SavedRelease => ({
  id: title,
  title,
  type: "movie",
  nextRelease,
  source: "tmdb",
  status: "released",
  userRating: 5,
  ...extra,
});
const titles = () => readOfflineList().map((item) => item.title);
const guestItem = (tmdbId: number, title: string, more = {}) => ({
  tmdbId,
  mediaType: "movie",
  title,
  status: "",
  nextRelease: "",
  listTypes: ["follow"],
  at: Date.now(),
  ...more,
});
const guestQueue = (items: object[], owner?: string) =>
  localStorage.setItem(GUEST_KEY, JSON.stringify({ v: 1, items, owner }));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("caches", { delete: deleteCache });
  deleteCache.mockClear();
  heard.mockClear();
  window.addEventListener(OFFLINE_LIST_EVENT, heard);
});
afterEach(() => {
  window.removeEventListener(OFFLINE_LIST_EVENT, heard);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the list kept for offline use", () => {
  it("keeps only title, date and poster, coming releases first", () => {
    setOfflineOwner("u1");
    writeOfflineList("u1", [
      saved("old", "2001-01-01"),
      saved("far", "2999-01-01"),
      saved("undated"),
      saved("zero", "0001-01-01T00:00:00Z"),
      saved("recent", "2020-05-05"),
      saved("soon", "2998-01-01", {
        posterUrl: "https://image.tmdb.org/t/p/w500/a.jpg",
      }),
      saved("hated", "2999-01-01", { listTypes: ["disliked"] }),
      saved("mixed", "1990-01-01", { listTypes: ["disliked", "follow"] }),
    ]);
    expect(titles()).toEqual([
      "soon",
      "far",
      "recent",
      "old",
      "mixed",
      "undated",
      "zero",
    ]);
    const stored = JSON.parse(localStorage.getItem(OFFLINE_LIST_KEY)!);
    expect(stored.items[0]).toEqual({
      title: "soon",
      date: "2998-01-01",
      posterUrl: "https://image.tmdb.org/t/p/w500/a.jpg",
    });
    expect(stored.items.at(-1)).toEqual({ title: "zero", date: "" });
    expect(offlinePosterUrls()).toEqual([
      "https://image.tmdb.org/t/p/w185/a.jpg",
    ]);
  });

  it("holds 200 titles and asks for the posters of the first 50", () => {
    setOfflineOwner("u1");
    writeOfflineList(
      "u1",
      Array.from({ length: 220 }, (_, n) =>
        saved(`t${n}`, "", {
          posterUrl: `https://image.tmdb.org/t/p/w500/${n}.jpg`,
        }),
      ),
    );
    expect(readOfflineList()).toHaveLength(200);
    expect(offlinePosterUrls()).toHaveLength(50);
  });

  it("announces a change only after it is stored, and nothing else", () => {
    const seen: (string | null)[] = [];
    const look = () => seen.push(localStorage.getItem(OFFLINE_LIST_KEY));
    window.addEventListener(OFFLINE_LIST_EVENT, look);
    setOfflineOwner("u1");
    setOfflineOwner("u1");
    writeOfflineList("u1", [saved("a")]);
    writeOfflineList("u1", [saved("a")]);
    writeOfflineList("u2", [saved("b")]);
    window.removeEventListener(OFFLINE_LIST_EVENT, look);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain('"items":null');
    expect(seen[1]).toContain('"title":"a"');
  });

  it("drops the previous person's list when another signs in", () => {
    setOfflineOwner("u1");
    writeOfflineList("u1", [saved("theirs")]);
    setOfflineOwner("u2");
    expect(titles()).toEqual([]);
  });

  it("on sign-out removes the list and the posters, then announces again", async () => {
    setOfflineOwner("u1");
    writeOfflineList("u1", [saved("a")]);
    heard.mockClear();
    clearOfflineList();
    expect(localStorage.getItem(OFFLINE_LIST_KEY)).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(deleteCache).toHaveBeenCalledWith("dd-posters-v1");
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2));

    // A tab that still believes it is signed in cannot bring the list back.
    writeOfflineList("u1", [saved("a")]);
    expect(localStorage.getItem(OFFLINE_LIST_KEY)).toBeNull();
  });

  it("does nothing on a sign-out where there was no list", () => {
    clearOfflineList();
    expect(heard).not.toHaveBeenCalled();
    expect(deleteCache).not.toHaveBeenCalled();
  });

  it("shows a guest their own queue", () => {
    guestQueue([
      guestItem(1, "mine"),
      guestItem(2, "hated", { listTypes: ["disliked"] }),
    ]);
    expect(titles()).toEqual(["mine"]);
  });

  it("hides what was already handed to an account from a guest", () => {
    guestQueue(
      [
        guestItem(1, "handed over"),
        guestItem(2, "added after", { guestLists: ["follow"] }),
      ],
      "u1",
    );
    expect(titles()).toEqual(["added after"]);
  });

  it("shows an account's empty list, not the guest queue", () => {
    guestQueue([guestItem(1, "guest")]);
    setOfflineOwner("u1");
    writeOfflineList("u1", []);
    expect(titles()).toEqual([]);
  });

  it.each(["{", '"x"', '{"v":2}', '{"v":1,"userId":"u","items":[null,7]}'])(
    "shows nothing for damaged data %s",
    (raw) => {
      localStorage.setItem(OFFLINE_LIST_KEY, raw);
      expect(titles()).toEqual([]);
    },
  );

  it("shows nothing when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => setOfflineOwner("u1")).not.toThrow();
    expect(titles()).toEqual([]);
  });
});
