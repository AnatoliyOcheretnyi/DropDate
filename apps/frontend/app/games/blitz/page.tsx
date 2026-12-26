import { Suspense } from "react";
import { BlitzScreen } from "../../../src/features/games/screens/BlitzScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/blitz");

export default function GamesBlitzPage() {
  return (
    <Suspense fallback={null}>
      <BlitzScreen />
    </Suspense>
  );
}
