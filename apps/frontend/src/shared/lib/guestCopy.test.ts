import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXAMPLE_PHRASES } from "../../features/vibe/types";
import { copy } from "./strings";

const src = join(__dirname, "../..");

// Screens a newcomer reads before signing in.
const GUEST_FILES = [
  "features/bridge/BridgeScreen.tsx",
  "features/vibe/components/VibeQueryBar.tsx",
  "features/vibe/components/VibeHowItWorks.tsx",
  "features/vibe/components/VibeUnderstanding.tsx",
  "features/home/components/HeroDiscoveryBar.tsx",
  "features/home/components/TopTen.tsx",
  "features/home/components/DiscoverySection.tsx",
  "features/games/screens/GamesHubScreen.tsx",
  "features/games/screens/BattleScreen.tsx",
  "features/games/screens/YearScreen.tsx",
  "features/games/screens/TimelineScreen.tsx",
  "widgets/AuthModal.tsx",
  "widgets/Footer.tsx",
  "widgets/GuestState.tsx",
  "widgets/authCopy.ts",
  "features/saved/components/GuestSavedList.tsx",
  "features/saved/components/GuestSaveNotice.tsx",
  "features/saved/components/SavedControlPanel.tsx",
  "features/home/components/HomeCalendar.tsx",
  "features/home/components/DailyPickCard.tsx",
  "features/profile/screens/ProfileScreen.tsx",
  "features/profile/components/AchievementsSection.tsx",
  "features/friends/screens/FriendsScreen.tsx",
  "features/games/screens/FriendTasteScreen.tsx",
];

const JARGON =
  /тайтл|release radar|cross-cultural|gateway|в TMDB|баттл|стрік|чарт|без AI|оголення|багато крові/i;

describe("guest copy", () => {
  it.each(GUEST_FILES)("%s speaks plain Ukrainian", (file) => {
    const text = readFileSync(join(src, file), "utf8");
    expect(text.split("\n").filter((line) => JARGON.test(line))).toEqual([]);
  });

  it("offers neutral example phrases", () => {
    expect(EXAMPLE_PHRASES.filter((phrase) => /оголен|кров|жах/i.test(phrase))).toEqual([]);
  });

  it("calls the email field by a Ukrainian word", () => {
    expect([copy.auth.emailLabel, copy.auth.forgotText, copy.auth.errorInvalidCredentials].join(" ")).not.toMatch(/email/i);
  });
});
