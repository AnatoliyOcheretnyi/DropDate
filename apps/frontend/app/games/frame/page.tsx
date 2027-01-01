import { Suspense } from "react";
import { FrameScreen } from "../../../src/features/games/screens/FrameScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/frame");

export default function GamesFramePage() {
  return (
    <Suspense fallback={null}>
      <FrameScreen />
    </Suspense>
  );
}
