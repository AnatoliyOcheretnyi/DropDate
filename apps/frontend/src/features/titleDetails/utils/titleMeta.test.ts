import { describe, expect, it } from "vitest";
import {
  buildTitleMetaRows,
  formatCountries,
  formatCountryName,
  formatTitleStatus,
} from "./titleMeta";

describe("formatTitleStatus", () => {
  it.each([
    ["Released", "Вийшов"],
    ["  released  ", "Вийшов"],
    ["Returning Series", "Виходить"],
    ["Ended", "Завершено"],
    ["Canceled", "Скасовано"],
    ["Cancelled", "Скасовано"],
    ["In Production", "У виробництві"],
    ["Post Production", "Постпродакшн"],
    ["Planned", "Заплановано"],
    ["Pilot", "Пілот"],
    ["Rumored", "За чутками"],
  ])("translates %s to %s", (input, expected) => {
    expect(formatTitleStatus(input)).toBe(expected);
  });

  it("keeps already localized Ukrainian statuses", () => {
    expect(formatTitleStatus("У прокаті")).toBe("У прокаті");
  });

  it("hides empty or unknown untranslated statuses", () => {
    expect(formatTitleStatus(undefined)).toBeNull();
    expect(formatTitleStatus("")).toBeNull();
    expect(formatTitleStatus("   ")).toBeNull();
    expect(formatTitleStatus("Some Unknown English Status")).toBeNull();
  });
});

describe("formatCountries", () => {
  it("translates known ISO codes to Ukrainian", () => {
    expect(formatCountryName("US")).toBe("США");
    expect(formatCountryName("gb")).toBe("Велика Британія");
    expect(formatCountryName("UK")).toBe("Велика Британія");
    expect(formatCountryName("UA")).toBe("Україна");
    expect(formatCountryName("JP")).toBe("Японія");
  });

  it("deduplicates and skips empty or invalid codes", () => {
    expect(formatCountries(["US", "GB", "US", "", "   ", "123", "ZZ"])).toBe(
      "США, Велика Британія",
    );
    expect(formatCountries(["", "ZZ"])).toBeNull();
    expect(formatCountries([])).toBeNull();
    expect(formatCountries(undefined)).toBeNull();
  });
});

describe("buildTitleMetaRows", () => {
  it("shows only localized non-empty unique rows for a movie", () => {
    const rows = buildTitleMetaRows({
      id: 693134,
      mediaType: "movie",
      title: "Дюна: Частина друга",
      status: "Released",
      originCountry: ["US"],
      releaseDate: "2024-02-27",
      runtime: 166,
      voteAverage: 8.2,
      voteCount: 5400,
      popularity: 170.6,
    });

    expect(rows).toEqual([
      { label: "Статус", value: "Вийшов" },
      { label: "Країна", value: "США" },
    ]);
  });

  it("returns no rows when a movie has no status or country", () => {
    const rows = buildTitleMetaRows({
      id: 1,
      mediaType: "movie",
      title: "Без метаданих",
      popularity: 42.1,
    });

    expect(rows).toEqual([]);
  });

  it("includes seasons and episodes for series when present", () => {
    const rows = buildTitleMetaRows({
      id: 10,
      mediaType: "tv",
      title: "Серіал",
      status: "Returning Series",
      originCountry: ["US", "GB"],
      seasonCount: 3,
      episodeCount: 24,
      popularity: 99.9,
    });

    expect(rows).toEqual([
      { label: "Статус", value: "Виходить" },
      { label: "Країна", value: "США, Велика Британія" },
      { label: "Сезони / епізоди", value: "3 сезонів · 24 епізодів" },
    ]);
  });

  it("omits zero counts for series", () => {
    expect(
      buildTitleMetaRows({
        id: 11,
        mediaType: "tv",
        title: "Новий серіал",
        seasonCount: 0,
        episodeCount: 0,
      }),
    ).toEqual([]);

    expect(
      buildTitleMetaRows({
        id: 12,
        mediaType: "tv",
        title: "Міні-серіал",
        seasonCount: 1,
        episodeCount: 0,
      }),
    ).toEqual([{ label: "Сезони / епізоди", value: "1 сезонів" }]);
  });
});
