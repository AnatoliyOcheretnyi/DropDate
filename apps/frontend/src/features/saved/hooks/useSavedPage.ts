"use client";

import { useState } from "react";
import { copy } from "../../../shared/lib/strings";
import { useSavedReleases } from "./useSavedReleases";

export function useSavedPage() {
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);

  const {
    saved,
    savedCount,
    isReady: isStorageReady,
    removeRelease,
    setSuggestionLists,
    updateListStats,
    refreshAll,
    isRefreshing,
  } = useSavedReleases();

  const handleRefreshAllClick = async () => {
    setRefreshMessage(null);
    try {
      const result = await refreshAll();
      if (!result || result.results.length === 0) {
        setRefreshMessage(copy.hints.noRefresh);
        return;
      }
      const failed = result.results.filter((item) => item.error);
      if (failed.length > 0) {
        setRefreshMessage(copy.hints.partialUpdate(failed.length));
      } else {
        setRefreshMessage(copy.hints.listUpdated);
      }
    } catch (err) {
      setRefreshMessage(
        err instanceof Error ? err.message : copy.errors.refreshFailed
      );
    }
  };

  return {
    handleRefreshAllClick,
    isRefreshing,
    isStorageReady,
    refreshMessage,
    removeRelease,
    saved,
    savedCount,
    setSuggestionLists,
    updateListStats,
  };
}
