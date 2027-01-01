"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ReleaseInfo, Suggestion } from "../../../shared/lib/release";
import type { ListType } from "../../../shared/types/releases";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { copy } from "../../../shared/lib/strings";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import type { SearchFilter } from "../types";
import { fetchSearchResults } from "../api/searchApi";

export function useSearchPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [title, setTitle] = useState("");
  const [filter, setFilter] = useState<SearchFilter>("all");
  const { saved, getListTypes, setSuggestionLists } =
    useSavedReleases();

  const currentQuery =
    searchParams.get("query")?.trim() ||
    (pathname === "/search" && searchParams.get("q")?.trim()) ||
    "";

  const searchQuery = useInfiniteQuery({
    queryKey: webQueryKeys.search(currentQuery),
    enabled: Boolean(currentQuery),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      const { ok, payload } = await fetchSearchResults(
        currentQuery,
        pageParam,
        signal
      );
      if (!ok || !payload) {
        throw new Error(copy.errors.searchFailed);
      }
      return payload;
    },
    getNextPageParam: (lastPage) =>
      lastPage.page < lastPage.totalPages ? lastPage.page + 1 : undefined,
  });

  useEffect(() => {
    setTitle(currentQuery);
    setFilter("all");
  }, [currentQuery]);

  const results = useMemo(
    () => searchQuery.data?.pages.flatMap((payload) => payload.results) ?? [],
    [searchQuery.data]
  );

  const pages = searchQuery.data?.pages ?? [];
  // People and the filmography ride on the first page only: paging through
  // titles must not repeat them.
  const firstPage = pages[0];
  const people = firstPage?.people ?? [];
  const person = firstPage?.person ?? null;
  const personTitles = useMemo(
    () => firstPage?.personTitles ?? [],
    [firstPage]
  );
  const totalPages = pages[0]?.totalPages ?? 1;
  const totalResults = pages[0]?.totalResults ?? 0;
  const page = pages[pages.length - 1]?.page ?? 1;
  const error = searchQuery.isError ? copy.errors.searchFailed : null;
  const isLoading = searchQuery.isLoading || searchQuery.isFetchingNextPage;

  const filteredResults = useMemo(() => {
    if (filter === "all") {
      return results;
    }
    return results.filter((item) => item.mediaType === filter);
  }, [filter, results]);

  const handleSelect = useCallback(
    async (suggestion: Suggestion) => {
      setTitle(suggestion.title);
      router.push(`/title/${suggestion.mediaType}/${suggestion.id}`);
    },
    [router]
  );

  const handleSearchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }
    router.push(`/search?query=${encodeURIComponent(trimmed)}`);
  };

  const handleLoadMore = () => {
    if (isLoading || !searchQuery.hasNextPage) {
      return;
    }
    void searchQuery.fetchNextPage();
  };

  const handleResultListChange = useCallback(
    (suggestion: Suggestion, next: ListType[]) => {
      const fallback: ReleaseInfo = {
        title: suggestion.title,
        type: suggestion.mediaType === "movie" ? "movie" : "series",
        nextRelease: "",
        source: "tmdb",
        posterUrl: suggestion.posterUrl,
        status: "released",
      };
      setSuggestionLists(suggestion, next, fallback);
    },
    [setSuggestionLists]
  );

  return {
    allResults: results,
    currentQuery,
    error,
    filter,
    filteredResults,
    getListTypes,
    handleLoadMore,
    handleResultListChange,
    handleSearchSubmit,
    handleSelect,
    isLoading,
    page,
    people,
    person,
    personTitles,
    savedCount: saved.length,
    setFilter,
    setTitle,
    title,
    totalPages,
    totalResults,
  };
}
