// @vitest-environment node
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { describe, expect, it, vi } from "vitest";
import { titleMetadata } from "../src/features/titleDetails/server/titleMetadata";
import type { Details } from "../src/shared/lib/release";
import robots from "./robots";

vi.mock("next/font/google", () => ({
  Manrope: () => ({ variable: "" }),
  Rubik: () => ({ variable: "" }),
}));
vi.mock("../src/features/titleDetails/server/loadTitle", () => ({
  loadTitle: vi.fn(),
}));

const CLOSED = [
  "/auth/reset",
  "/auth/verify",
  "/calendar",
  "/friends",
  "/friends/[id]",
  "/friends/activity",
  "/friends/lists/[listId]",
  "/offline",
  "/profile",
  "/profile/dev",
  "/saved",
  "/search",
  "/shared/[token]",
];

const OPEN = [
  "/",
  "/account/delete",
  "/privacy",
  "/support",
  "/terms",
  "/bridge",
  "/changelog",
  "/games",
  "/games/akinator",
  "/games/battle",
  "/games/blitz",
  "/games/frame",
  "/games/friend-taste",
  "/games/people",
  "/games/timeline",
  "/games/wheel",
  "/games/year",
  "/mood",
  "/person/[id]",
  "/title/[mediaType]/[id]",
  "/vibe",
  "/world",
];

const appDir = __dirname;

const routes = (dir = ""): string[] =>
  readdirSync(path.join(appDir, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return routes(`${dir}/${entry.name}`);
    return entry.name === "page.tsx" ? [dir || "/"] : [];
  });

// As in Next, the deepest `robots` between the root layout and the page wins.
async function robotsOf(route: string) {
  const segments = route.split("/").filter(Boolean);
  const files = ["layout.tsx"];
  segments.forEach((_, index) =>
    files.push(path.join(...segments.slice(0, index + 1), "layout.tsx"))
  );
  files.push(path.join(...segments, "page.tsx"));

  let result: Metadata["robots"];
  for (const file of files) {
    const absolute = path.join(appDir, file);
    if (!existsSync(absolute)) continue;
    const { metadata } = (await import(/* @vite-ignore */ absolute)) as {
      metadata?: Metadata;
    };
    if (metadata && "robots" in metadata) result = metadata.robots;
  }
  return result;
}

describe("what search engines may index", () => {
  it("has a decision for every page", () => {
    expect(routes().sort()).toEqual([...CLOSED, ...OPEN].sort());
  });

  it.each(CLOSED)("keeps %s out of the index", async (route) => {
    expect(await robotsOf(route)).toMatchObject({ index: false });
  }, 20_000);

  it.each(OPEN)("leaves %s open", async (route) => {
    expect(await robotsOf(route)).toMatchObject({ index: true, follow: true });
  }, 20_000);

  it("leaves a title open with its own metadata", () => {
    const metadata = titleMetadata(
      { mediaType: "movie", id: 550 },
      { mediaType: "movie", title: "Бійцівський клуб" } as Details
    );
    expect(metadata).not.toHaveProperty("robots");
  });

  it("adds no second robots tag to a 404", async () => {
    const { metadata } = await import("./not-found");
    expect(metadata.robots).toBeNull();
  });

  it("lets crawlers open every page, so they can read the noindex", () => {
    expect(robots().rules).toEqual([{ userAgent: "*", allow: "/" }]);
  });
});
