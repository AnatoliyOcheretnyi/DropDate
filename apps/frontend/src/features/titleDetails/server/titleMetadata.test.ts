// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Details } from "../../../shared/lib/release";
import { parseTitleParams, titleDate, titleMetadata } from "./titleMetadata";

const movie: Details = {
  id: 7,
  mediaType: "movie",
  title: "Маяк",
  releaseDate: "2024-03-05",
  overview: "Вигадана історія.",
  posterUrl: "https://image.tmdb.org/t/p/w342/p.jpg",
};
const series: Details = { id: 8, mediaType: "tv", title: "Гавань", firstAirDate: "2023-03-10" };
const route = { mediaType: "movie", id: 7 } as const;
const tv = { mediaType: "tv", id: 8 } as const;

describe("titleMetadata", () => {
  it("names a film, its date, its own address and a large poster", () => {
    const meta = titleMetadata(route, movie);
    expect(meta.title).toBe("Маяк (2024): дата виходу фільму");
    expect(meta.description).toBe("Дата виходу: 5 березня 2024 р. Вигадана історія.");
    expect(meta.alternates).toEqual({ canonical: "/title/movie/7" });
    expect(meta.openGraph).toMatchObject({
      type: "video.movie",
      url: "/title/movie/7",
      images: ["https://image.tmdb.org/t/p/w780/p.jpg"],
    });
    expect(meta.twitter).toMatchObject({ images: ["https://image.tmdb.org/t/p/w780/p.jpg"] });
  });

  it("promises a new episode only when there is a date for it", () => {
    expect(titleMetadata(tv, { ...series, nextAirDate: "2027-01-02" }).title).toBe(
      "Гавань: коли вийде нова серія"
    );
    expect(titleMetadata(tv, series).title).toBe("Гавань (2023)");
    expect(titleDate(series)).toEqual({ label: "Перший показ", date: "10 березня 2023 р." });
  });

  it.each([undefined, "", "soon"])("survives the date %j, no poster and no overview", (releaseDate) => {
    const meta = titleMetadata(route, { id: 7, mediaType: "movie", title: "Маяк", releaseDate });
    expect(meta.title).toBe("Маяк: дата виходу фільму");
    expect(meta.description).toBe("Маяк на DropDate.");
    expect(meta.openGraph).toMatchObject({ images: ["/opengraph-image"] });
  });

  it("falls back to the backdrop and cuts a long description at a word", () => {
    const meta = titleMetadata(route, {
      ...movie,
      posterUrl: undefined,
      backdropUrl: "https://image.tmdb.org/t/p/w780/b.jpg",
      overview: "довгий опис ".repeat(40),
    });
    expect(meta.openGraph).toMatchObject({ images: ["https://image.tmdb.org/t/p/w780/b.jpg"] });
    expect(meta.description!.length).toBeLessThanOrEqual(160);
    expect(meta.description).toMatch(/(довгий|опис)…$/);
  });

  it("keeps only its own address when there is nothing to say", () => {
    expect(titleMetadata(route, null)).toEqual({ alternates: { canonical: "/title/movie/7" } });
  });
});

describe("parseTitleParams", () => {
  it("accepts a film or series number up to int32", () => {
    expect(parseTitleParams({ mediaType: "tv", id: "2147483647" })).toEqual({
      mediaType: "tv",
      id: 2147483647,
    });
  });

  it.each([
    ["person", "1"],
    ["movie", "0"],
    ["movie", "01"],
    ["movie", "-1"],
    ["movie", "1.5"],
    ["movie", "1e3"],
    ["movie", "12abc"],
    ["movie", "2147483648"],
  ])("refuses %s/%s", (mediaType, id) => {
    expect(parseTitleParams({ mediaType, id })).toBeNull();
  });
});
