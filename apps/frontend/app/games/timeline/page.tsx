import { TimelineScreen } from "../../../src/features/games/screens/TimelineScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/timeline");

export default function GamesTimelinePage() {
  return <TimelineScreen />;
}
