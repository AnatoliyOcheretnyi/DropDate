import { Suspense } from "react";
import { BattleScreen } from "../../../src/features/games/screens/BattleScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/battle");

export default function GamesBattlePage() {
  return (
    <Suspense fallback={null}>
      <BattleScreen />
    </Suspense>
  );
}
