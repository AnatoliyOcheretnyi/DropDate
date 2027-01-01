"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { ListType } from "../../../shared/types/releases";
import type { Suggestion } from "../../../shared/lib/release";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { premiereRange } from "../../calendar/api/premieres";
import { usePremieres } from "../../calendar/hooks/usePremieres";
import {
  addDays,
  parseLocalDay,
  toDateKey,
} from "../../calendar/utils/localDay";

/**
 * Lists that mean "I am waiting for this". Status lists (watched, favorite,
 * disliked) describe titles already consumed, so they never produce a calendar
 * entry -- the same rule the full calendar screen uses.
 */
const SUBSCRIPTION_LISTS: ListType[] = ["follow", "watchlist"];

const DAYS = 7;

export type WeekEvent = {
  id: string;
  tmdbId?: number;
  mediaType: Suggestion["mediaType"];
  title: string;
  posterUrl?: string;
  backdropUrl?: string;
  isSeries: boolean;
  /** A title the person is waiting for. */
  isOwn: boolean;
  /** Only for a new season, from the second on. */
  season?: number;
};

export type WeekDay = {
  dateKey: string;
  date: Date;
  weekdayLabel: string;
  dayLabel: string;
  isToday: boolean;
  events: WeekEvent[];
};

const WEEKDAY_FMT = new Intl.DateTimeFormat("uk-UA", { weekday: "short" });
const DAY_FMT = new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long" });

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const stripDot = (value: string) => value.replace(/\.$/, "");

const noSubscription = () => () => {};
const currentDayKey = () => toDateKey(new Date());
const unknownDayKey = () => null;

/**
 * The seven days starting today, filled from the user's tracked titles, or with
 * the public premieres when none of those falls within the week.
 *
 * This is a rolling window, not the Monday-based calendar week the /calendar
 * screen shows: on the home page "what's coming" should start now, not on a
 * Monday that may already be behind.
 *
 * The page HTML is cached, so it can be read on a later day or in another time
 * zone than the one that built it. The dates stay blank there and appear in the
 * browser; otherwise React reports a hydration mismatch and redraws the page.
 */
export function useWeekAhead() {
  const {
    saved,
    isReady: isListReady,
    isSavedLoaded,
    savedError,
    isSavedRetrying,
    retrySaved,
  } = useSavedReleases();
  // Before this the list is unknown, which is not the same as empty.
  const isReady = isListReady && isSavedLoaded;

  const dayKey = useSyncExternalStore(noSubscription, currentDayKey, unknownDayKey);

  const own = useMemo(() => {
    // Moves on in a tab left open past midnight.
    const today = parseLocalDay(dayKey ?? undefined) ?? startOfDay(new Date());
    const horizon = addDays(today, DAYS - 1);
    const byDay = new Map<string, WeekEvent[]>();
    const ids = new Set<string>();
    let trackedCount = 0;
    let nearest: Date | null = null;

    saved.forEach((item) => {
      const lists = item.listTypes?.length ? item.listTypes : (["follow"] as ListType[]);
      if (!lists.some((list) => SUBSCRIPTION_LISTS.includes(list))) {
        return;
      }
      trackedCount += 1;
      const mediaType =
        item.mediaType || (item.type === "movie" ? "movie" : "tv");
      ids.add(`${mediaType}:${item.tmdbId}`);

      const day = parseLocalDay(item.nextRelease);
      if (!day) {
        return;
      }
      if (day >= today && (nearest === null || day < nearest)) {
        nearest = day;
      }
      if (day < today || day > horizon) {
        return;
      }

      const key = toDateKey(day);
      const event: WeekEvent = {
        id: item.id,
        tmdbId: item.tmdbId,
        mediaType,
        title: item.title,
        posterUrl: item.posterUrl,
        backdropUrl: item.backdropUrl,
        isSeries: item.type !== "movie",
        isOwn: true,
      };
      byDay.set(key, [...(byDay.get(key) ?? []), event]);
    });

    return { byDay, ids, trackedCount, nearest: nearest as Date | null };
  }, [saved, dayKey]);

  // Asked for only once the day is the reader's own and the list has settled.
  const needsPremieres =
    dayKey !== null && own.byDay.size === 0 && (isReady || savedError);
  const today = startOfDay(new Date());
  const premieres = usePremieres(
    premiereRange(today, addDays(today, DAYS - 1), today),
    needsPremieres,
  );
  const items = needsPremieres ? premieres.items : undefined;

  return useMemo(() => {
    const isDayKnown = dayKey !== null;
    const today = startOfDay(new Date());
    const todayKey = toDateKey(today);

    const premieresByDay = new Map<string, WeekEvent[]>();
    items?.forEach((item) => {
      const day = parseLocalDay(item.releaseDate)!;
      const key = toDateKey(day);
      premieresByDay.set(key, [
        ...(premieresByDay.get(key) ?? []),
        {
          id: `premiere:${item.mediaType}:${item.id}:${item.season ?? 0}`,
          tmdbId: item.id,
          mediaType: item.mediaType,
          title: item.title,
          posterUrl: item.posterUrl,
          backdropUrl: item.backdropUrl,
          isSeries: item.mediaType === "tv",
          isOwn: own.ids.has(`${item.mediaType}:${item.id}`),
          season: item.season,
        },
      ]);
    });
    const byDay = own.byDay.size > 0 ? own.byDay : premieresByDay;

    const days: WeekDay[] = Array.from({ length: DAYS }, (_, index) => {
      const date = addDays(today, index);
      const dateKey = toDateKey(date);
      return {
        dateKey,
        date,
        // A non-breaking space keeps the line height until the day is known.
        weekdayLabel: isDayKnown
          ? stripDot(WEEKDAY_FMT.format(date)).toUpperCase()
          : "\u00a0",
        dayLabel: isDayKnown ? DAY_FMT.format(date) : "\u00a0",
        isToday: dateKey === todayKey,
        // Two per day, as designed -- more would make the columns ragged.
        events: (byDay.get(dateKey) ?? []).slice(0, 2),
      };
    });

    return {
      days,
      trackedCount: own.trackedCount,
      nearestRelease: own.nearest,
      isReady,
      savedError,
      isSavedRetrying,
      retrySaved,
      /** Null while the week shows the person's own titles. */
      premieres: needsPremieres || (!isReady && !savedError && own.byDay.size === 0)
        ? {
            // Cached data may answer before the saved list has settled.
            state: needsPremieres ? premieres.state : ("loading" as const),
            partial: premieres.partial,
            isFetching: premieres.isFetching,
            retry: premieres.retry,
          }
        : null,
    };
  }, [own, items, isReady, dayKey, savedError, isSavedRetrying, retrySaved, needsPremieres, premieres.state, premieres.partial, premieres.isFetching, premieres.retry]);
}
