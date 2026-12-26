import { GamesHubScreen } from "../../src/features/games/screens/GamesHubScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games");

export default function GamesPage() {
  return <GamesHubScreen />;
}
