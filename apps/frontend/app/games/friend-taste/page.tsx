import { FriendTasteScreen } from "../../../src/features/games/screens/FriendTasteScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/friend-taste");

export default function GamesFriendTastePage() {
  return <FriendTasteScreen />;
}
