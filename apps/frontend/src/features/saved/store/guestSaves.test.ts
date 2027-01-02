import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimGuestSaves,
  clearGuestSaves,
  GUEST_SAVES_KEY,
  queueGuestSave,
  readGuestSaves,
  removeGuestLists,
  setGuestLists,
  useGuestSaves,
  visibleGuestSaves,
} from "./guestSaves";

const film = (tmdbId: number) => ({
  tmdbId,
  mediaType: "movie" as const,
  title: `Фільм ${tmdbId}`,
  status: "released",
  nextRelease: "",
});
const DAY = 24 * 60 * 60 * 1000;
const stored = () =>
  readGuestSaves().map((item) => [item.tmdbId, item.owner, item.listTypes]);
const guests = () =>
  visibleGuestSaves(readGuestSaves()).map((item) => [
    item.tmdbId,
    item.listTypes,
  ]);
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

  it("gives an entry to the account that claims it, and leaves later saves to the guest", () => {
    queueGuestSave(film(1), ["follow"]);
    claimGuestSaves("viewer");
    reload();
    queueGuestSave(film(2), ["follow"]);
    expect(stored()).toEqual([
      [1, "viewer", ["follow"]],
      [2, undefined, ["follow"]],
    ]);
    expect(guests()).toEqual([[2, ["follow"]]]);
    claimGuestSaves("other");
    expect(stored()).toEqual([
      [1, "viewer", ["follow"]],
      [2, "other", ["follow"]],
    ]);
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
    },
  );

  it("lets the latest verdict win, whatever its priority", () => {
    queueGuestSave(film(1), ["favorite"]);
    queueGuestSave(film(1), ["disliked"]);
    expect(readGuestSaves()[0].listTypes).toEqual(["disliked"]);
  });

  describe("a title an account waits for, chosen again by a guest", () => {
    const claimed = () => {
      queueGuestSave(film(1), ["favorite"]);
      claimGuestSaves("viewer");
    };

    it("is a second entry that the guest changes and removes alone", () => {
      claimed();
      queueGuestSave(film(1), ["watched"]);
      setGuestLists(film(1), ["liked"]);
      expect(guests()).toEqual([[1, ["liked"]]]);
      // The same list as the account's: taking it back is still the guest's only.
      setGuestLists(film(1), ["favorite"]);
      setGuestLists(film(1), []);
      expect(stored()).toEqual([[1, "viewer", ["favorite"]]]);
    });

    it("is one again once that account claims it, the later verdict on top", () => {
      vi.useFakeTimers({ now: 1000, toFake: ["Date"] });
      claimed();
      vi.setSystemTime(2000);
      queueGuestSave(film(1), ["watched", "watchlist"]);
      claimGuestSaves("viewer");
      expect(stored()).toEqual([[1, "viewer", ["watched", "watchlist"]]]);
    });

    it("stays two for another account", () => {
      claimed();
      queueGuestSave(film(1), ["watched"]);
      claimGuestSaves("other");
      expect(stored()).toEqual([
        [1, "viewer", ["favorite"]],
        [1, "other", ["watched"]],
      ]);
    });

    it("is shown to its account as one before it is claimed", () => {
      claimed();
      queueGuestSave(film(1), ["watchlist"]);
      expect(
        visibleGuestSaves(readGuestSaves(), "viewer").map(
          (item) => item.listTypes,
        ),
      ).toEqual([["favorite", "watchlist"]]);
    });
  });

  describe("a queue written by the version before, with one owner", () => {
    const old = (tmdbId: number, extra: object) => ({
      ...film(tmdbId),
      at: Date.now(),
      ...extra,
    });
    const write = (...items: object[]) =>
      localStorage.setItem(
        GUEST_SAVES_KEY,
        JSON.stringify({ v: 1, owner: "viewer", items }),
      );

    it("keeps the owner's part hidden and the guest's later choice in view", () => {
      write(
        old(1, { listTypes: ["follow"] }),
        old(2, {
          listTypes: ["follow", "watched"],
          guestLists: ["watched"],
          heldVerdict: "favorite",
        }),
        old(3, { listTypes: ["watchlist"], guestLists: ["watchlist"] }),
      );
      expect(stored()).toEqual([
        [1, "viewer", ["follow"]],
        [2, "viewer", ["follow", "favorite"]],
        [2, undefined, ["watched"]],
        [3, undefined, ["watchlist"]],
      ]);
      expect(guests()).toEqual([
        [2, ["watched"]],
        [3, ["watchlist"]],
      ]);
    });

    it("is rewritten in the new shape without losing anything", () => {
      write(old(1, { listTypes: ["follow"] }));
      queueGuestSave(film(2), ["follow"]);
      const raw = JSON.parse(localStorage.getItem(GUEST_SAVES_KEY)!);
      expect(raw.owner).toBeUndefined();
      reload();
      expect(stored()).toEqual([
        [1, "viewer", ["follow"]],
        [2, undefined, ["follow"]],
      ]);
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
    removeGuestLists(film(1), [undefined]);
    expect(useGuestSaves.getState().limitReached).toBe(false);
  });

  it("does not count what waits for an account against a guest's 50", () => {
    for (let id = 1; id <= 50; id += 1) queueGuestSave(film(id), ["follow"]);
    claimGuestSaves("viewer");
    for (let id = 51; id <= 100; id += 1)
      expect(queueGuestSave(film(id), ["follow"])).toBe("queued");
    expect(queueGuestSave(film(101), ["follow"])).toBe("full");
    reload();
    expect(readGuestSaves()).toHaveLength(100);
    // Claimed together with the account's own 50: none of them is cut off.
    claimGuestSaves("viewer");
    expect(readGuestSaves()).toHaveLength(100);
  });

  it("keeps items for 90 days and drops older ones", () => {
    vi.useFakeTimers({ now: 0 });
    queueGuestSave(film(1), ["follow"]);
    vi.setSystemTime(89 * DAY);
    expect(readGuestSaves()).toHaveLength(1);
    vi.setSystemTime(91 * DAY);
    expect(readGuestSaves()).toEqual([]);
  });

  it.each([
    ["the guest's", false],
    ["an account's", true],
  ])("keeps %s title until 30 days after its date", (_, claim) => {
    vi.useFakeTimers({ now: Date.parse("2027-01-01") });
    const nextRelease = "2027-12-01";
    queueGuestSave({ ...film(1), nextRelease }, ["follow"]);
    if (claim) claimGuestSaves("viewer");
    vi.setSystemTime(Date.parse("2027-12-31"));
    expect(readGuestSaves()).toHaveLength(1);
    vi.setSystemTime(Date.parse("2027-12-31") + 1);
    expect(readGuestSaves()).toEqual([]);
  });

  it("keeps a title with a near or past date for the full 90 days", () => {
    vi.useFakeTimers({ now: Date.parse("2027-01-01") });
    queueGuestSave({ ...film(1), nextRelease: "2027-01-02" }, ["follow"]);
    queueGuestSave({ ...film(2), nextRelease: "2020-01-01" }, ["follow"]);
    vi.setSystemTime(Date.parse("2027-01-01") + 89 * DAY);
    expect(readGuestSaves()).toHaveLength(2);
    vi.setSystemTime(Date.parse("2027-01-01") + 91 * DAY);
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
