"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import type { Suggestion } from "../../../shared/lib/release";
import { fetchDiscoverResults } from "../api/discoverApi";
import { fetchSimilarTitles } from "../api/similarApi";
import {
  readTastePicks,
  syncTastePicks,
  tasteKey,
  toggleTastePick,
  useTastePicks,
  type TastePick,
} from "../store/tastePicks";
import {
  hasVoteCounts,
  limitRecent,
  mergeSimilar,
  POSTER_COUNT,
  POSTER_GENRES,
  replaceUnpicked,
  selectPosters,
  suggestionKey,
  withPicks,
} from "../utils/tastePicker";

const HOUR = 60 * 60 * 1000;

type PosterPage = { page: number; hasMore: boolean; groups: Suggestion[][] };

const toSuggestion = (pick: TastePick): Suggestion => ({
  id: pick.tmdbId,
  mediaType: pick.mediaType,
  title: pick.title,
  year: pick.year,
  posterUrl: pick.posterUrl,
});

const toPool = (pages: PosterPage[]) =>
  POSTER_GENRES.map((_, index) =>
    pages.flatMap((page) => page.groups[index] ?? []),
  );

async function fetchPosterPage(
  page: number,
  signal: AbortSignal,
): Promise<PosterPage> {
  const answers = await Promise.allSettled(
    POSTER_GENRES.map((genre) =>
      fetchDiscoverResults([genre], [], page, signal, { known: true }),
    ),
  );
  const found = answers.flatMap((answer) =>
    answer.status === "fulfilled" ? [answer.value] : [],
  );
  if (!found.length) throw new Error("Не вдалося завантажити постери");
  return {
    page,
    hasMore: found.some((answer) => answer.hasMore),
    groups: answers.map((answer) =>
      answer.status === "fulfilled" ? (answer.value.results ?? []) : [],
    ),
  };
}

/** The twelve posters, and the exchange of the unpicked ones for others. */
export function useTastePosters() {
  const items = useTastePicks((state) => state.items);
  const isRead = useTastePicks((state) => state.isRead);
  const [slots, setSlots] = useState<Suggestion[]>([]);
  const seenRef = useRef(new Set<string>());
  const busyRef = useRef(false);
  const [moreFailed, setMoreFailed] = useState(false);

  useEffect(() => {
    syncTastePicks();
  }, []);

  const query = useInfiniteQuery({
    queryKey: webQueryKeys.tastePosters(),
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => fetchPosterPage(pageParam, signal),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    // The grid must not change under the finger on a return to the tab.
    staleTime: HOUR,
    refetchOnWindowFocus: false,
  });
  const pool = useMemo(
    () => (query.data ? toPool(query.data.pages) : null),
    [query.data],
  );
  const picks = useMemo(() => items.map(toSuggestion), [items]);
  const known = useMemo(() => pool !== null && hasVoteCounts(pool), [pool]);
  const currentYear = new Date().getFullYear();
  const { hasNextPage, fetchNextPage, isFetching, isFetchNextPageError } = query;

  useEffect(() => {
    if (!pool || !isRead || slots.length) return;
    const kept = readTastePicks().map(toSuggestion);
    const found = selectPosters(
      pool,
      new Set(kept.map(suggestionKey)),
      POSTER_COUNT - kept.length,
      currentYear,
      kept,
    );
    if (
      known &&
      found.length + kept.length < POSTER_COUNT &&
      hasNextPage &&
      !isFetchNextPageError &&
      query.data?.pages.length === 1
    ) {
      if (!isFetching) void fetchNextPage();
      return;
    }
    if (!found.length && (!known || !kept.length)) return;
    const first = [...kept, ...found];
    first.forEach((item) => seenRef.current.add(suggestionKey(item)));
    setSlots(first);
  }, [
    pool, isRead, slots.length, known, currentYear, hasNextPage,
    isFetchNextPageError, query.data, isFetching, fetchNextPage,
  ]);

  const grid = useMemo(() => {
    const shown = withPicks(slots, picks);
    return known ? limitRecent(shown, picks, currentYear) : shown;
  }, [slots, picks, known, currentYear]);

  const showOthers = async () => {
    if (busyRef.current || !pool) return;
    busyRef.current = true;
    setMoreFailed(false);
    try {
      const year = new Date().getFullYear();
      const picked = () => new Set(readTastePicks().map(tasteKey));
      const need = () =>
        (known ? POSTER_COUNT : grid.length) - picked().size;
      const unseen = (from: Suggestion[][]) =>
        selectPosters(
          from,
          new Set([...seenRef.current, ...picked()]),
          need(),
          year,
          readTastePicks().map(toSuggestion),
        );

      let from = pool;
      let fresh = unseen(from);
      if (fresh.length < need() && query.hasNextPage) {
        const result = await query.fetchNextPage();
        if (result.isError) {
          setMoreFailed(true);
          return;
        }
        from = toPool(result.data?.pages ?? []);
        fresh = unseen(from);
      }
      if (fresh.length < need()) {
        // Everything has been offered: start over, without what is on screen.
        seenRef.current = new Set();
        fresh = [
          ...fresh,
          ...selectPosters(
            from,
            new Set([...grid, ...fresh].map(suggestionKey).concat([...picked()])),
            need() - fresh.length,
            year,
            [...readTastePicks().map(toSuggestion), ...fresh],
          ),
        ];
      }
      const kept = readTastePicks().map(toSuggestion);
      const replaced = replaceUnpicked(withPicks(grid, kept), picked(), fresh);
      const availableSlots = replaced.length - kept.length;
      const filled = [...replaced, ...fresh.slice(availableSlots)];
      const next = hasVoteCounts(from)
        ? limitRecent(filled, [...kept, ...fresh], year)
        : filled;
      next.forEach((item) => seenRef.current.add(suggestionKey(item)));
      setSlots(next);
    } finally {
      busyRef.current = false;
    }
  };

  return {
    grid,
    picks: items,
    toggle: (item: Suggestion) =>
      toggleTastePick({
        tmdbId: item.id,
        mediaType: item.mediaType,
        title: item.title,
        posterUrl: item.posterUrl,
        year: item.year,
      }),
    isLoading: query.isPending || (!slots.length && query.isFetchingNextPage),
    isError: query.isError && !query.data,
    // Judged by what came, not by the grid, which is filled a render later.
    isEmpty:
      !items.length &&
      pool !== null &&
      !selectPosters(pool, new Set(), 1, new Date().getFullYear()).length,
    retry: () => void query.refetch(),
    showOthers: () => void showOthers(),
    isLoadingMore: query.isFetchingNextPage,
    moreFailed,
  };
}

/** Titles like the picked ones; asked for only on the button. */
export function useTasteRecommendations(picks: TastePick[]) {
  const key = picks.map(tasteKey).sort().join(",");
  const [askedKey, setAskedKey] = useState<string | null>(null);
  const active = Boolean(key) && askedKey === key;

  const query = useQuery({
    queryKey: webQueryKeys.tasteSimilar(key),
    enabled: active,
    queryFn: async ({ signal }) => {
      const answers = await Promise.allSettled(
        picks.map((pick) => fetchSimilarTitles(pick, signal)),
      );
      if (answers.every((answer) => answer.status === "rejected"))
        throw new Error("Не вдалося завантажити поради");
      return {
        found: Object.fromEntries(
          answers.flatMap((answer, index) =>
            answer.status === "fulfilled"
              ? [[tasteKey(picks[index]), answer.value]]
              : [],
          ),
        ) as Record<string, Suggestion[]>,
        partial: answers.some((answer) => answer.status === "rejected"),
      };
    },
    // An incomplete answer is asked again the next time.
    staleTime: (current) => (current.state.data?.partial ? 0 : HOUR),
    refetchOnWindowFocus: false,
  });

  const recommendations = useMemo(
    () =>
      query.data
        ? mergeSimilar(
            picks.map((pick) => ({
              key: tasteKey(pick),
              title: pick.title,
              items: query.data.found[tasteKey(pick)] ?? [],
            })),
          )
        : [],
    [query.data, picks],
  );

  const retry = () => void query.refetch({ cancelRefetch: false });

  return {
    key,
    active,
    recommendations,
    isLoading: query.isPending || (query.isFetching && !query.data),
    isError: query.isError && !query.data,
    isPartial: Boolean(query.data?.partial),
    ask: () => {
      if (active && (query.isError || query.data?.partial)) retry();
      setAskedKey(key);
    },
    reset: () => setAskedKey(null),
    retry,
  };
}
