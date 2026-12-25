import { describe, expect, it } from "vitest";
import { formatEpisodeLabel, formatNotificationTitle, notificationRoute } from "./presentation";
import type { NotificationItem } from "../types/notifications";

const episode = {
  eventType: "episode_release",
  title: "Severance",
  seasonNumber: 2,
  episodeNumber: 3,
} as NotificationItem;

describe("notification presentation", () => {
  it("formats episode coordinates", () => {
    expect(formatEpisodeLabel(episode)).toBe("S2E3");
    expect(formatNotificationTitle(episode)).toBe("Вийшла серія S2E3");
  });

  it("formats social notifications", () => {
    expect(formatNotificationTitle({
      eventType: "friend_request",
      title: "Оля",
    } as NotificationItem)).toContain("Оля");
  });
});

describe("notification routes", () => {
  const route = (item: Partial<NotificationItem>) => notificationRoute(item as NotificationItem);

  it("opens the duels for a game challenge and friends for friendship", () => {
    expect(route({ eventType: "game_challenge", mediaType: "social" })).toBe("/games#duels");
    expect(route({ eventType: "friend_request", mediaType: "social" })).toBe("/friends");
    expect(route({ eventType: "friend_accepted", mediaType: "social" })).toBe("/friends");
  });

  it("opens the title, or nothing without one", () => {
    expect(route({ eventType: "movie_release", mediaType: "movie", tmdbId: 5 })).toBe("/title/movie/5");
    expect(route({ eventType: "movie_release", mediaType: "movie", tmdbId: 0 })).toBeNull();
  });
});
