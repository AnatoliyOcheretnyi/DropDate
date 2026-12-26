import { Suspense } from "react";
import { YearScreen } from "../../../src/features/games/screens/YearScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/year");

export default function GamesYearPage() {
  return (
    <Suspense fallback={null}>
      <YearScreen />
    </Suspense>
  );
}
