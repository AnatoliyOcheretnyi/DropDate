import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimGuestSaves,
  clearGuestSaves,
  GUEST_SAVES_KEY,
  queueGuestSave,
  readGuestOwner,
  readGuestSaves,
  removeGuestLists,
  setGuestLists,
  useGuestSaves,
} from "./guestSaves";

const film = (tmdbId: number) => ({
  tmdbId,
  mediaType: "movie" as const,
  title: `Фільм ${tmdbId}`,
  status: "released",
  nextRelease: "",
});
const reload = () =>
  useGuestSaves.setState({
    items: [],
    limitReached: false,
    storageUnavailable: false,
  });

beforeEach(() => {
  localStorage.clear();
  reload();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("guest save queue", () => {
  it("survives a reload, one item per title, without anything about a person", () => {
    queueGuestSave(film(1), ["follow"]);
    queueGuestSave(film(1), ["watchlist"]);
    reload();
    expect(readGuestSaves()).toMatchObject([
      { tmdbId: 1, listTypes: ["follow", "watchlist"] },
    ]);
    const stored = JSON.parse(localStorage.getItem(GUEST_SAVES_KEY)!);
    expect(stored.v).toBe(1);
    expect(Object.keys(stored.items[0]).sort()).toEqual([
      "at",
      "listTypes",
      "mediaType",
      "nextRelease",
      "status",
      "title",
      "tmdbId",
    ]);
  });

  it("remembers who the queue belongs to until it empties", () => {
    queueGuestSave(film(1), ["follow"]);
    claimGuestSaves("viewer");
    reload();
    queueGuestSave(film(2), ["follow"]);
    removeGuestLists(film(1));
    expect(readGuestOwner()).toBe("viewer");
    expect(JSON.parse(localStorage.getItem(GUEST_SAVES_KEY)!).owner).toBe(
      "viewer",
    );
    removeGuestLists(film(2));
    queueGuestSave(film(3), ["follow"]);
    expect(readGuestOwner()).toBeUndefined();
  });

  it.each([undefined, 7, "", null, {}])(
    "reads a queue whose owner is %j as nobody's",
    (owner) => {
      const item = { ...film(1), listTypes: ["follow"], at: Date.now() };
      localStorage.setItem(
        GUEST_SAVES_KEY,
        JSON.stringify({ v: 1, items: [item], owner }),
      );
      expect(readGuestSaves()).toEqual([item]);
      expect(readGuestOwner()).toBeUndefined();
    },
  );

  it("lets the latest verdict win, whatever its priority", () => {
    queueGuestSave(film(1), ["favorite"]);
    queueGuestSave(film(1), ["disliked"]);
    expect(readGuestSaves()[0].listTypes).toEqual(["disliked"]);
  });

  describe("the owner's hidden verdict", () => {
    const claimed = () => {
      queueGuestSave(film(1), ["favorite"]);
      claimGuestSaves("viewer");
    };
    const lists = () => {
      reload();
      return [...readGuestSaves()[0].listTypes].sort();
    };

    it("returns once the guest takes the new verdict back", () => {
      claimed();
      setGuestLists(film(1), ["watched"]);
      expect(lists()).toEqual(["watched"]);
      setGuestLists(film(1), ["liked"]);
      setGuestLists(film(1), []);
      expect(lists()).toEqual(["favorite"]);
      expect(readGuestSaves()[0].guestLists).toBeUndefined();
    });

    it("returns when the guest moves the title to the watchlist", () => {
      claimed();
      queueGuestSave(film(1), ["watched"]);
      setGuestLists(film(1), ["watchlist"]);
      expect(lists()).toEqual(["favorite", "watchlist"]);
    });

    it("survives the guest choosing it too and then another one", () => {
      claimed();
      setGuestLists(film(1), ["favorite"]);
      setGuestLists(film(1), ["watched"]);
      setGuestLists(film(1), []);
      expect(lists()).toEqual(["favorite"]);
    });

    it("goes when the guest takes that same list back", () => {
      claimed();
      setGuestLists(film(1), ["favorite"]);
      setGuestLists(film(1), []);
      expect(readGuestSaves()).toEqual([]);
    });

    it("gives way to the guest's verdict once a replay begins", () => {
      claimed();
      setGuestLists(film(1), ["watched"]);
      claimGuestSaves("viewer");
      expect(lists()).toEqual(["watched"]);
      expect(readGuestSaves()[0].heldVerdict).toBeUndefined();
    });
  });

  it("refuses the 51st title and keeps the old ones", () => {
    for (let id = 1; id <= 50; id += 1) queueGuestSave(film(id), ["follow"]);
    expect(queueGuestSave(film(51), ["follow"])).toBe("full");
    expect(queueGuestSave(film(1), ["watchlist"])).toBe("queued");
    expect(readGuestSaves().map((item) => item.tmdbId)).toEqual(
      Array.from({ length: 50 }, (_, index) => index + 1),
    );
    expect(useGuestSaves.getState().limitReached).toBe(true);
    removeGuestLists(film(1));
    expect(useGuestSaves.getState().limitReached).toBe(false);
  });

  it("keeps items for 90 days and drops older ones", () => {
    vi.useFakeTimers({ now: 0 });
    queueGuestSave(film(1), ["follow"]);
    vi.setSystemTime(89 * 24 * 60 * 60 * 1000);
    expect(readGuestSaves()).toHaveLength(1);
    vi.setSystemTime(91 * 24 * 60 * 60 * 1000);
    expect(readGuestSaves()).toEqual([]);
  });

  it.each(["{oops", "null", "7", '{"v":2,"items":[]}', '{"v":1,"items":{}}'])(
    "reads damaged storage %s as empty and can write over it",
    (raw) => {
      localStorage.setItem(GUEST_SAVES_KEY, raw);
      expect(readGuestSaves()).toEqual([]);
      // Damaged is not the same as unavailable: nothing is claimed about the browser.
      expect(useGuestSaves.getState().storageUnavailable).toBe(false);
      expect(queueGuestSave(film(1), ["follow"])).toBe("queued");
      expect(readGuestSaves()).toHaveLength(1);
    },
  );

  it("keeps the valid items among bad ones", () => {
    const good = { ...film(1), listTypes: ["follow"], at: Date.now() };
    localStorage.setItem(
      GUEST_SAVES_KEY,
      JSON.stringify({
        v: 1,
        items: [
          null,
          { ...good, tmdbId: -1 },
          { ...good, tmdbId: 2, listTypes: "follow" },
          { ...good, tmdbId: 3, listTypes: ["nonsense"] },
          { ...good, tmdbId: 4, title: 5 },
          good,
        ],
      }),
    );
    expect(readGuestSaves()).toEqual([good]);
  });

  it("keeps the queue in memory when storage is unavailable", () => {
    for (const method of ["getItem", "setItem", "removeItem"] as const)
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error("denied");
      });
    queueGuestSave(film(1), ["follow"]);
    queueGuestSave(film(2), ["follow"]);
    expect(readGuestSaves()).toHaveLength(2);
    expect(useGuestSaves.getState().storageUnavailable).toBe(true);
    clearGuestSaves();
    expect(readGuestSaves()).toEqual([]);
  });
});

describe("a choice made earlier", () => {
  it("keeps its time, and does not age a newer save of the same title", () => {
    localStorage.clear();
    const title = {
      tmdbId: 1,
      mediaType: "movie" as const,
      title: "Фільм",
      status: "released",
      nextRelease: "",
    };
    const earlier = Date.now() - 1000;
    queueGuestSave(title, ["liked"], earlier);
    expect(readGuestSaves()[0].at).toBe(earlier);
    queueGuestSave(title, ["follow"]);
    const fresh = readGuestSaves()[0].at;
    queueGuestSave(title, ["watchlist"], earlier);
    expect(readGuestSaves()[0].at).toBe(fresh);
  });
});
