import type { Metadata } from "next";
import { OfflineScreen } from "../../src/features/offline/screens/OfflineScreen";
import { noindexMetadata } from "../../src/shared/lib/noindexMetadata";

// public/sw.js stores this page and shows it under the address that did not
// open, so nothing here may depend on the server or on the path.
export const metadata: Metadata = { ...noindexMetadata, title: "Без мережі" };

export default function OfflinePage() {
  return <OfflineScreen />;
}
