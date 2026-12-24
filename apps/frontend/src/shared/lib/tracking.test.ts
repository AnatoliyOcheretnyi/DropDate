import { describe, expect, it } from "vitest";
import { canMarkEpisode, episodeNote, formatAirDate, isSamePosition } from "./tracking";

const now = new Date(2026, 11, 24);

describe("series tracking helpers", () => {
  it("formats the air date without shifting the day and adds a foreign year", () => {
    expect(formatAirDate("2026-01-01", now)).toBe("1 січ.");
    expect(formatAirDate("2027-01-12", now)).toBe("12 січ. 2027");
    expect(formatAirDate(undefined, now)).toBe("");
    expect(formatAirDate("2026-13-01", now)).toBe("");
  });
  it("describes each availability, treating a missing one as aired", () => {
    expect(canMarkEpisode({})).toBe(true);
    expect(episodeNote({}, now)).toBe("Наступна серія");
    expect(episodeNote({ rewatch: true }, now)).toBe("Повторний перегляд");
    expect(canMarkEpisode({ availability: "upcoming" })).toBe(false);
    expect(episodeNote({ availability: "upcoming", airDate: "2026-12-30" }, now)).toBe("Ще не вийшла · 30 груд.");
    expect(episodeNote({ availability: "upcoming", rewatch: true }, now)).toBe("Ще не вийшла");
    expect(canMarkEpisode({ availability: "unknown" })).toBe(false);
    expect(episodeNote({ availability: "unknown" }, now)).toBe("Не вдалося перевірити дату виходу");
  });
  it("compares both parts of a position", () => {
    expect(isSamePosition({ seasonNumber: 1, episodeNumber: 2 }, { seasonNumber: 1, episodeNumber: 2 })).toBe(true);
    expect(isSamePosition({ seasonNumber: 1, episodeNumber: 2 }, { seasonNumber: 2, episodeNumber: 2 })).toBe(false);
  });
});
