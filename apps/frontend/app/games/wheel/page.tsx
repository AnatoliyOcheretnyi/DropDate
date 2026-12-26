import { WheelScreen } from "../../../src/features/games/screens/WheelScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/wheel");

export default function GamesWheelPage() {
  return <WheelScreen />;
}
