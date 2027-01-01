import { describe, expect, it } from "vitest";
import {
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
