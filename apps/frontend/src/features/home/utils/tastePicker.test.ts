import { describe, expect, it } from "vitest";
import {
  limitRecent,
  mergeSimilar,
  replaceUnpicked,
  selectPosters,
  suggestionKey,
  withPicks,
} from "./tastePicker";

const item = (id: number, year = "2000", posterUrl = "p") => ({
  id,
  mediaType: "movie" as const,
  title: String(id),
  year,
  posterUrl,
});
const ids = (items: { id: number }[]) => items.map((entry) => entry.id);

describe("posters", () => {
  it("balances represented decades even when the top votes favour one", () => {
    const groups = [[item(1)], [item(2, "1990")], [item(3)], [item(4), item(5, "1999")]];
    const voted = groups.map((group) =>
      group.map((entry) => ({ ...entry, voteCount: 5000 - entry.id })),
    );
    expect(ids(selectPosters(voted, new Set(), 4, 2027))).toEqual([1, 2, 3, 5]);
    expect(ids(selectPosters(groups, new Set(), 4, 2027))).toEqual([1, 2, 3, 4]);
  });

  it("keeps series among the posters although films gather more votes", () => {
    // As /discover?known=1 answers: film, series, film, series; the most voted
    // film of a genre outnumbers its most voted series.
    const groups = Array.from({ length: 12 }, (_, genre) =>
      [1, 2].flatMap((n) => {
        const year = String(1990 + ((genre + n) % 3) * 10);
        return [
          { ...item(genre * 10 + n, year), voteCount: 30000 - n },
          {
            ...item(genre * 10 + n, year),
            mediaType: "tv" as const,
            voteCount: 16000 - n,
          },
        ];
      }),
    );
    const chosen = selectPosters(groups, new Set(), 12, 2027);
    expect(chosen.map((entry) => entry.mediaType)).toContain("tv");
    expect(chosen.filter((entry) => entry.mediaType === "tv")).toHaveLength(6);
    const next = selectPosters(
      groups,
      new Set(chosen.map(suggestionKey)),
      12,
      2027,
    );
    expect(next.filter((entry) => entry.mediaType === "tv")).toHaveLength(6);
  });

  it("counts the guest's picks when balancing films and series", () => {
    const groups = [1, 2, 3, 4].map((genre) => [
      { ...item(genre), voteCount: 30000 },
      { ...item(genre), mediaType: "tv" as const, voteCount: 16000 },
    ]);
    const films = [item(91), item(92), item(93)];
    const chosen = selectPosters(groups, new Set(), 3, 2027, films);
    expect(chosen.map((entry) => entry.mediaType)).toEqual(["tv", "tv", "tv"]);
  });

  it("counts picks and fresh titles before filling gaps or retaining old slots", () => {
    const entries = [1, 2, 3, 4, 5].map((id) => ({
      ...item(id, id % 2 ? "2026" : "2027"),
      voteCount: 4000,
    }));
    const kept = [item(9, "2026")];
    const fresh = selectPosters([entries], new Set(), 5, 2027, kept);
    expect(ids(fresh)).toEqual([1, 2]);
    const slots = replaceUnpicked([...kept, ...entries.slice(1)], new Set(["movie:9"]), fresh);
    expect(ids(limitRecent(slots, [...kept, ...fresh], 2027))).toEqual([9, 1, 2]);
    const legacy = entries.map(({ id, year }) => item(id, year));
    expect(selectPosters([legacy], new Set(), 5, 2027, kept)).toHaveLength(5);
  });

  it("takes one per genre from a decade not taken yet", () => {
    const groups = [
      [item(1, "2024")],
      [item(2, "2025"), item(3, "1995")],
      [item(4, "2021"), item(5, "2022")],
    ];
    expect(ids(selectPosters(groups, new Set(), 3, 2027))).toEqual([1, 3, 4]);
  });

  it("skips the unusable and the repeated, then fills from the rest", () => {
    const groups = [
      [item(1, "2030"), item(2, "2000", ""), item(3), item(4)],
      [item(3), item(5)],
    ];
    expect(ids(selectPosters(groups, new Set(), 12, 2027))).toEqual([3, 5, 4]);
    expect(ids(selectPosters(groups, new Set(["movie:3"]), 12, 2027))).toEqual([
      4, 5,
    ]);
  });

  it("puts a pick from elsewhere into an unpicked place", () => {
    const slots = [item(1), item(2), item(3)];
    expect(ids(withPicks(slots, [item(3), item(9)]))).toEqual([1, 9, 3]);
    expect(
      ids(
        replaceUnpicked(slots, new Set([suggestionKey(item(2))]), [item(7)]),
      ),
    ).toEqual([7, 2, 3]);
  });
  it("prefers Ukrainian titles and highest voteCount when present, without duplicates", () => {
    const groups = [
      [
        { ...item(1, "2020"), title: "English Hit", voteCount: 10000 },
        { ...item(2, "2021"), title: "Мало голосів", voteCount: 200 },
        { ...item(3, "2022"), title: "Дюна", voteCount: 5000 },
        { ...item(3, "2022"), title: "Дюна", voteCount: 5000 },
      ],
      [
        { ...item(4, "2010"), title: "English B", vote_count: 8000 },
        { ...item(5, "2015"), title: "Інтерстеллар", vote_count: 9000 },
      ],
    ];
    expect(ids(selectPosters(groups, new Set(), 4, 2027))).toEqual([
      3, 5, 4, 2,
    ]);
  });

  it("keeps incoming order when voteCount is absent", () => {
    const groups = [
      [
        { ...item(1, "2020"), title: "First English" },
        { ...item(2, "2021"), title: "Друга українська" },
      ],
      [
        { ...item(3, "2010"), title: "Third English" },
        { ...item(4, "2015"), title: "Четверта українська" },
      ],
    ];
    expect(ids(selectPosters(groups, new Set(), 4, 2027))).toEqual([
      1, 3, 2, 4,
    ]);
  });
});

describe("similar titles", () => {
  it("takes one from each in turn, without repeats and picked ones", () => {
    const merged = mergeSimilar([
      { key: "movie:1", title: "А", items: [item(10), item(2), item(11)] },
      { key: "movie:2", title: "Б", items: [item(10), item(20)] },
    ]);
    expect(merged.map((entry) => [entry.item.id, entry.because])).toEqual([
      [10, "А"],
      [20, "Б"],
      [11, "А"],
    ]);
  });
});
