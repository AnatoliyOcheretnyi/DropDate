import { describe, expect, it } from "vitest";
import { metadata as privacy } from "../../../app/privacy/page";
import { metadata as terms } from "../../../app/terms/page";
import { metadata as support } from "../../../app/support/page";
import { metadata as accountDelete } from "../../../app/account/delete/page";
import { metadata as mood } from "../../../app/mood/page";
import { metadata as bridge } from "../../../app/bridge/page";
import { metadata as world } from "../../../app/world/page";
import { metadata as vibe } from "../../../app/vibe/page";
import { metadata as changelog } from "../../../app/changelog/page";
import { metadata as calendar } from "../../../app/calendar/page";
import { metadata as games } from "../../../app/games/page";
import { metadata as gamesFrame } from "../../../app/games/frame/page";
import { metadata as gamesPeople } from "../../../app/games/people/page";
import { metadata as gamesAkinator } from "../../../app/games/akinator/page";
import { metadata as gamesBattle } from "../../../app/games/battle/page";
import { metadata as gamesBlitz } from "../../../app/games/blitz/page";
import { metadata as gamesWheel } from "../../../app/games/wheel/page";
import { metadata as gamesFriendTaste } from "../../../app/games/friend-taste/page";
import { metadata as gamesYear } from "../../../app/games/year/page";
import { metadata as gamesTimeline } from "../../../app/games/timeline/page";

const pages = {
  "/privacy": privacy,
  "/terms": terms,
  "/support": support,
  "/account/delete": accountDelete,
  "/mood": mood,
  "/bridge": bridge,
  "/world": world,
  "/vibe": vibe,
  "/changelog": changelog,
  "/calendar": calendar,
  "/games": games,
  "/games/frame": gamesFrame,
  "/games/people": gamesPeople,
  "/games/akinator": gamesAkinator,
  "/games/battle": gamesBattle,
  "/games/blitz": gamesBlitz,
  "/games/wheel": gamesWheel,
  "/games/friend-taste": gamesFriendTaste,
  "/games/year": gamesYear,
  "/games/timeline": gamesTimeline,
};

describe("public page metadata", () => {
  it("gives every page a distinct title and description", () => {
    const entries = Object.values(pages);
    expect(new Set(entries.map((page) => page.title)).size).toBe(entries.length);
    expect(new Set(entries.map((page) => page.description)).size).toBe(entries.length);
  });

  it.each(Object.entries(pages))("links to %s with matching cards", (path, page) => {
    const { title, description } = page;
    expect(title).toMatch(/[а-яіїєґ]/i);
    expect(description).toMatch(/[а-яіїєґ]/i);
    expect(JSON.stringify(page)).not.toMatch(/tmdb|грід|підказ/i);
    expect(page.alternates?.canonical).toBe(path);
    const card = { title: `${title} — DropDate`, description };
    expect(page.openGraph).toMatchObject({
      ...card,
      siteName: "DropDate",
      url: path,
      type: "website",
      locale: "uk_UA",
      images: ["/opengraph-image"],
    });
    expect(page.twitter).toMatchObject({
      ...card,
      card: "summary_large_image",
      images: ["/twitter-image"],
    });
  });
});
