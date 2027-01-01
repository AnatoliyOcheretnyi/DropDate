"use client";

import { Suspense } from "react";
import { useSavedReleases } from "../features/saved/hooks/useSavedReleases";
import { Header } from "./Header";

function HeaderWithCount() {
  const { savedCount } = useSavedReleases();
  return <Header savedCount={savedCount} />;
}

/** The header and phone navigation for a page that has no screen of its own. */
export function SiteHeader() {
  return (
    <Suspense fallback={null}>
      <HeaderWithCount />
    </Suspense>
  );
}
