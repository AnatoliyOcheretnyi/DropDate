import { Suspense } from "react";
import { WorldScreen } from "../../src/features/world/WorldScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/world");

export default function WorldPage() {
  return (
    <Suspense
      fallback={<main className="world-loading">Відкриваємо світ кіно…</main>}
    >
      <WorldScreen />
    </Suspense>
  );
}
