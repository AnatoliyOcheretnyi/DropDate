import {Suspense} from "react";
import { MoodScreen } from "../../src/features/mood/screens/MoodScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/mood");

export default function MoodPage() {
  return <Suspense fallback={<main className="world-loading">Готуємо підбір…</main>}><MoodScreen /></Suspense>;
}
