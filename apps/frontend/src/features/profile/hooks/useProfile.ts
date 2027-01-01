"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Suggestion } from "../../../shared/lib/release";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { useSuggestions } from "../../../shared/hooks/useSuggestions";
import { useAuth } from "../../../shared/state/auth";

export function useProfile() {
  const router = useRouter();
  const { user, logout, isLoading: authLoading } = useAuth();
  const { saved, savedCount, isSuggestionSaved } = useSavedReleases();
  const [title, setTitle] = useState("");
  const [selectedSuggestion, setSelectedSuggestion] =
    useState<Suggestion | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const blurTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [isAuthOpen, setIsAuthOpen] = useState(false);

  const handleClearSelection = useCallback(() => {
    setSelectedSuggestion(null);
  }, []);

  const { suggestions, isFetching: isFetchingSuggestions } = useSuggestions(
    title,
    selectedSuggestion,
    handleClearSelection
  );

  const handleSearchToggle = () => {
    setIsSearchOpen((prev) => !prev);
  };

  const handleSearchClose = useCallback(() => {
    setIsSearchOpen(false);
  }, []);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }
    setSelectedSuggestion(null);
    setIsSearchOpen(false);
    router.push(`/search?query=${encodeURIComponent(trimmed)}`);
  };

  const handleSuggestionSelect = useCallback(
    (suggestion: Suggestion) => {
      setSelectedSuggestion(suggestion);
      setTitle(suggestion.title);
      setIsSearchOpen(false);
      router.push(`/title/${suggestion.mediaType}/${suggestion.id}`);
    },
    [router]
  );

  const handleLogout = async () => {
    if (await logout()) router.push("/");
  };

  const handleNav = (view: string) => {
    if (view === "saved") {
      router.push("/saved");
      return;
    }
    router.push("/");
  };

  const initials = user?.email ? user.email.slice(0, 2).toUpperCase() : "DD";

  return {
    authLoading,
    blurTimeoutRef,
    handleLogout,
    handleNav,
    handleSearchClose,
    handleSearchToggle,
    handleSubmit,
    handleSuggestionSelect,
    initials,
    isAuthOpen,
    isSearchOpen,
    isSuggestionSaved,
    isFetchingSuggestions,
    saved,
    savedCount,
    setIsAuthOpen,
    setTitle,
    suggestions,
    title,
    user,
  };
}
