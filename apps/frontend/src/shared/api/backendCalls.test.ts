// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../../..");

const files = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return path === "app/api" ? [] : files(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)
      ? [path]
      : [];
  });

const sources = [...files("src"), ...files("app")].map((path) => ({
  path: relative(".", path),
  code: readFileSync(join(root, path), "utf8"),
}));

/** Every file that may call fetch itself, and why. */
const RAW_FETCH: Record<string, string> = {
  "src/shared/api/backendFetch.ts": "the wrapper",
  "src/shared/state/backendWake.ts": "/api/health",
  "src/shared/lib/analytics.ts": "/api/events",
  "src/features/world/WorldGlobe.tsx": "a static file",
  "src/shared/api/backendProxy.ts": "server side",
  "src/features/titleDetails/server/loadTitle.ts": "server side",
  "app/page.tsx": "server side",
  "app/sitemap.ts": "server side",
};

describe("requests to the app API", () => {
  it("go through the wake-aware request, apart from health and events", () => {
    const direct = sources
      .filter(({ code }) => /(?<![\w.])(window\.|globalThis\.)?fetch\(/.test(code))
      .map(({ path }) => path)
      .filter((path) => !(path in RAW_FETCH));
    expect(direct).toEqual([]);
  });

  it("leaves session renewal to fetchWithAuth, not to a hand-made header", () => {
    const byHand = sources
      .filter(({ path }) => path !== "src/shared/state/auth.tsx")
      .filter(({ code }) => /\b(requestApi|webApi|backendFetch)\b/.test(code))
      .filter(({ code }) => /authorization\s*:/i.test(code))
      .map(({ path }) => path);
    expect(byHand).toEqual([]);
  });

  it("never marks a write that a second send would double", () => {
    const onceOnly = [
      "src/features/friends/api/friendsApi.ts",
      "src/features/friends/screens/FriendsActivityScreen.tsx",
      "src/features/games/screens/GamesHubScreen.tsx",
      "src/features/games/store/resultSaves.ts",
      "src/features/home/hooks/useDailyPick.ts",
      "src/features/profile/hooks/useTasteTournament.ts",
      "src/features/profile/screens/ProfileScreen.tsx",
      "src/features/profile/screens/ProfileDevScreen.tsx",
      "src/features/titleDetails/components/RecommendToFriend.tsx",
      "src/widgets/AuthModal.tsx",
      "app/auth/reset/ResetPasswordScreen.tsx",
    ];
    for (const path of onceOnly) {
      const source = sources.find((file) => file.path === path);
      expect(source, path).toBeDefined();
      expect(source!.code, path).not.toMatch(/wake:\s*"repeat"/);
    }
  });
});
