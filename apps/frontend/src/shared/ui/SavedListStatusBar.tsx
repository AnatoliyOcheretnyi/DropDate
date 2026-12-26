"use client";

import type { ComponentProps } from "react";
import { useSavedReleases } from "../../features/saved/hooks/useSavedReleases";
import { ListStatusBar } from "./ListStatusBar";

/** The status buttons of the saved lists: they wait for the lists to load. */
export function SavedListStatusBar(
  props: Omit<ComponentProps<typeof ListStatusBar>, "disabled">,
) {
  const { isSavedLoaded } = useSavedReleases();
  return <ListStatusBar {...props} disabled={!isSavedLoaded} />;
}
