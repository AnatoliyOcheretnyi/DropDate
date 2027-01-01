"use client";

import { useCallback, useMemo, useState } from "react";
import { useBrowserValue } from "../../../shared/hooks/useBrowserValue";
import { useQuery } from "@tanstack/react-query";
import type { Suggestion } from "../../../shared/lib/release";
import type { ListType, SavedRelease } from "../../../shared/types/releases";
import { fetchWithAuth } from "../../../shared/state/auth";
import { apiResult } from "../../../shared/api/apiResult";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { useAuth } from "../../../shared/state/auth";
import type { NotificationsResponse } from "../../notifications/types/notifications";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { fetchCalendarDates } from "../api/calendarDates";
import { premiereRange, type Premiere } from "../api/premieres";
import { addDays, parseLocalDay, toDateKey } from "../utils/localDay";
import { usePremieres } from "./usePremieres";

export type CalendarMode = "week" | "month";
export type CalendarView = "all" | "my";

// Lists that represent titles the user is tracking / plans to watch, i.e. the
// "subscriptions" the calendar is built from. Status lists (favorite/watched/
// disliked) describe already-consumed titles and are intentionally excluded.
const SUBSCRIPTION_LISTS: ListType[] = ["follow", "watchlist"];
// How many undated subscriptions get a fresh date looked up at once.
const DATE_LOOKUP_LIMIT = 20;

export const isSubscription = (item: SavedRelease) =>
  (item.listTypes?.length ? item.listTypes : (["follow"] as ListType[])).some(
    (list) => SUBSCRIPTION_LISTS.includes(list)
  );

export type CalendarEvent = {
  id: string;
  tmdbId?: number;
  mediaType: Suggestion["mediaType"];
  title: string;
  posterUrl?: string;
  backdropUrl?: string;
  type: SavedRelease["type"];
  status: SavedRelease["status"];
  date: Date;
  dateKey: string;
  /** From the public premieres list, not from the person's own lists. */
  premiere?: boolean;
  season?: number;
};

export function toPremiereEvent(item: Premiere, today: Date): CalendarEvent {
  const date = parseLocalDay(item.releaseDate)!;
  const dateKey = toDateKey(date);
  return {
    id: `premiere:${item.mediaType}:${item.id}:${item.season ?? 0}`,
    tmdbId: item.id,
    mediaType: item.mediaType,
    title: item.title,
    posterUrl: item.posterUrl,
    backdropUrl: item.backdropUrl,
    type: item.mediaType === "movie" ? "movie" : "series",
    // By day: today's premiere is still ahead at any hour.
    status: dateKey < toDateKey(today) ? "released" : "upcoming",
    date,
    dateKey,
    premiere: true,
    season: item.season,
  };
}

export type CalendarDay = {
  date: Date;
  dateKey: string;
  dayNumber: number;
  weekdayLabel: string;
  isToday: boolean;
  isPast: boolean;
  isCurrentMonth: boolean;
  events: CalendarEvent[];
};

const MONTH_FMT = new Intl.DateTimeFormat("uk-UA", {
  month: "long",
  year: "numeric",
});
const RANGE_FMT = new Intl.DateTimeFormat("uk-UA", {
  day: "numeric",
  month: "short",
});
const WEEKDAY_FMT = new Intl.DateTimeFormat("uk-UA", { weekday: "short" });

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const startOfToday = () => startOfDay(new Date());
const currentDay = () => new Date().toDateString();

// Monday-first start of the week containing `date`.
const startOfWeek = (date: Date) => {
  const start = startOfDay(date);
  const day = start.getDay(); // 0 = Sunday
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(start, diff);
};

const startOfMonth = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), 1);

const capitalize = (value: string) =>
  value.length === 0 ? value : value[0].toUpperCase() + value.slice(1);

export function useCalendarReleases(
  view: CalendarView = "my",
  defaultMode: CalendarMode = "month",
  rollingWeek = false
) {
  const { saved, savedCount, isReady, isRemoteReady } = useSavedReleases();
  const { user, accessToken, isLoading } = useAuth();
  const [chosenMode, setChosenMode] = useState<CalendarMode | null>(null);
  const mode = chosenMode ?? defaultMode;
  const setMode = useCallback((next: CalendarMode) => {
    setChosenMode(next);
  }, []);
  const [anchor, setAnchor] = useState<Date>(() => startOfToday());
  // The day picked in the month grid.
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  // The page HTML is built on an earlier day, so it names no month.
  const isDayKnown = useBrowserValue(currentDay) !== null;
  const today = useMemo(() => startOfToday(), []);
  const todayKey = useMemo(() => toDateKey(today), [today]);
  const weekStart = useMemo(
    () => (rollingWeek ? startOfDay(anchor) : startOfWeek(anchor)),
    [anchor, rollingWeek]
  );

  const range = useMemo(() => {
    const start =
      mode === "week" ? weekStart : startOfMonth(anchor);
    const end =
      mode === "week"
        ? addDays(start, 6)
        : new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    const period = premiereRange(start, end, today);
    if (!period || mode === "week") return period;
    // The month grid also shows the days of its neighbours.
    const shown = premiereRange(
      startOfWeek(start),
      addDays(startOfWeek(end), 6),
      today
    );
    return shown && { ...shown, clipped: period.clipped };
  }, [anchor, mode, today, weekStart]);
  const premieres = usePremieres(range, view === "all");
  const premiereItems = premieres.items;

  const premiereEvents = useMemo<CalendarEvent[]>(() => {
    const collected = new Map<string, CalendarEvent>();
    premiereItems?.forEach((item) => {
      const event = toPremiereEvent(item, today);
      collected.set(event.id, event);
    });
    return Array.from(collected.values());
  }, [premiereItems, today]);

  // Past releases are pulled from the persistent notifications log so they keep
  // showing on the calendar even after the title is removed from subscriptions
  // (notification rows are tied to the user, not to the saved list).
  const historyQuery = useQuery({
    queryKey: webQueryKeys.releaseHistory(user?.id ?? "guest"),
    enabled: Boolean(user && accessToken),
    queryFn: async ({ signal }) => {
      const response = await apiResult<NotificationsResponse>(
        await fetchWithAuth("/api/notifications?limit=500", { signal }, user?.id),
      );
      if (!response.ok) {
        // Throwing keeps the history that is already loaded on a failed refetch.
        throw new Error("Failed to load release history");
      }
      return response.payload?.items ?? [];
    },
    staleTime: 1000 * 60,
  });

  // Subscriptions saved before the server filled dates have none. A fresh one
  // is looked up for this screen only and is never written back.
  const undated = useMemo(
    () =>
      saved
        .filter(
          (item) =>
            isSubscription(item) && item.tmdbId && !parseLocalDay(item.nextRelease)
        )
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, DATE_LOOKUP_LIMIT),
    [saved]
  );
  const datesQuery = useQuery({
    queryKey: webQueryKeys.calendarDates(
      user?.id ?? "guest",
      undated.map((item) => item.id)
    ),
    enabled: Boolean(
      user && accessToken && isRemoteReady && undated.length > 0
    ),
    queryFn: ({ signal }) => fetchCalendarDates(undated, signal),
    staleTime: 1000 * 60 * 60 * 6,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const freshDates = datesQuery.data;

  const historyItems = historyQuery.data;
  // A guest has neither a server list nor a history to wait for.
  const canShowHint =
    !isLoading &&
    isReady &&
    (!user ||
      (Boolean(accessToken) && isRemoteReady && historyItems !== undefined));

  const subscriptionEvents = useMemo<CalendarEvent[]>(() => {
    const collected: CalendarEvent[] = [];
    saved.forEach((item) => {
      if (!isSubscription(item)) {
        return;
      }
      let parsed = parseLocalDay(item.nextRelease);
      let status = item.status;
      if (!parsed) {
        // A series may answer with an episode that has already aired.
        const fresh = parseLocalDay(freshDates?.[item.id]);
        if (!fresh || fresh < today) {
          return;
        }
        parsed = fresh;
        status = "upcoming";
      }
      const localDate = parsed;
      collected.push({
        id: item.id,
        tmdbId: item.tmdbId,
        mediaType: item.mediaType || (item.type === "movie" ? "movie" : "tv"),
        title: item.title,
        posterUrl: item.posterUrl,
        backdropUrl: item.backdropUrl,
        type: item.type,
        status,
        date: localDate,
        dateKey: toDateKey(localDate),
      });
    });
    return collected;
  }, [saved, freshDates, today]);

  const historyEvents = useMemo<CalendarEvent[]>(() => {
    if (!historyItems) {
      return [];
    }
    const collected: CalendarEvent[] = [];
    historyItems.forEach((item) => {
      if (item.mediaType === "social" || !item.releaseDate) {
        return;
      }
      const localDate = parseLocalDay(item.releaseDate);
      if (!localDate) {
        return;
      }
      collected.push({
        id: `history:${item.id}`,
        tmdbId: item.tmdbId,
        mediaType: item.mediaType,
        title: item.title,
        posterUrl: item.posterUrl,
        backdropUrl: item.backdropUrl,
        type: item.mediaType === "movie" ? "movie" : "series",
        status: "released",
        date: localDate,
        dateKey: toDateKey(localDate),
      });
    });
    return collected;
  }, [historyItems]);

  const ownEvents = useMemo<CalendarEvent[]>(() => {
    const map = new Map<string, CalendarEvent>();
    const put = (event: CalendarEvent) => {
      const dedupKey = `${event.tmdbId ?? event.title}:${event.mediaType}:${event.dateKey}`;
      if (!map.has(dedupKey)) {
        map.set(dedupKey, event);
      }
    };
    // Subscriptions win over history for the same title/date (they carry live
    // status and link back to the saved item id).
    subscriptionEvents.forEach(put);
    historyEvents.forEach(put);
    return Array.from(map.values());
  }, [subscriptionEvents, historyEvents]);

  const events = view === "all" ? premiereEvents : ownEvents;

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    events.forEach((event) => {
      const bucket = map.get(event.dateKey);
      if (bucket) {
        bucket.push(event);
      } else {
        map.set(event.dateKey, [event]);
      }
    });
    // The server already orders premieres by how much they are awaited.
    if (view === "my") {
      map.forEach((bucket) =>
        bucket.sort((a, b) => a.title.localeCompare(b.title, "uk"))
      );
    }
    return map;
  }, [events, view]);

  const buildDay = useCallback(
    (date: Date, monthRef: number): CalendarDay => {
      const dateKey = toDateKey(date);
      return {
        date,
        dateKey,
        dayNumber: date.getDate(),
        weekdayLabel: capitalize(WEEKDAY_FMT.format(date)),
        isToday: dateKey === todayKey,
        isPast: date < today,
        isCurrentMonth: date.getMonth() === monthRef,
        events: eventsByDay.get(dateKey) || [],
      };
    },
    [eventsByDay, today, todayKey]
  );

  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) =>
        buildDay(addDays(weekStart, index), anchor.getMonth())
      ),
    [anchor, buildDay, weekStart]
  );

  const monthWeeks = useMemo(() => {
    const monthRef = anchor.getMonth();
    const gridStart = startOfWeek(startOfMonth(anchor));
    const lastDay = new Date(anchor.getFullYear(), monthRef + 1, 0);
    const weeks: CalendarDay[][] = [];
    let cursor = gridStart;
    while (cursor <= lastDay || weeks.length === 0) {
      const row = Array.from({ length: 7 }, (_, index) =>
        buildDay(addDays(cursor, index), monthRef)
      );
      weeks.push(row);
      cursor = addDays(cursor, 7);
    }
    return weeks;
  }, [anchor, buildDay]);

  const periodDays = useMemo(
    () => (mode === "week" ? weekDays : monthWeeks.flat()),
    [mode, weekDays, monthWeeks]
  );

  const periodEventCount = useMemo(() => {
    if (mode === "week") {
      return weekDays.reduce((sum, day) => sum + day.events.length, 0);
    }
    const monthRef = anchor.getMonth();
    const yearRef = anchor.getFullYear();
    return events.filter(
      (event) =>
        event.date.getMonth() === monthRef &&
        event.date.getFullYear() === yearRef
    ).length;
  }, [mode, weekDays, events, anchor]);

  const upcomingCount = useMemo(
    () => events.filter((event) => event.date >= today).length,
    [events, today]
  );

  const nextReleaseDate = useMemo(() => {
    let nearest: Date | null = null;
    for (const { date } of events) {
      if (date >= today && (!nearest || date < nearest)) {
        nearest = date;
      }
    }
    return nearest;
  }, [events, today]);

  const goToNextRelease = useCallback(() => {
    if (nextReleaseDate) {
      setFocusedKey(null);
      setAnchor(nextReleaseDate);
    }
  }, [nextReleaseDate]);

  const periodLabel = useMemo(() => {
    if (mode === "month") {
      return capitalize(MONTH_FMT.format(anchor));
    }
    const end = addDays(weekStart, 6);
    return `${RANGE_FMT.format(weekStart)} – ${RANGE_FMT.format(end)}`;
  }, [anchor, mode, weekStart]);

  const weekdayLabels = useMemo(() => {
    const monday = startOfWeek(new Date(2024, 0, 1)); // any Monday reference
    return Array.from({ length: 7 }, (_, index) =>
      capitalize(WEEKDAY_FMT.format(addDays(monday, index)))
    );
  }, []);

  const goPrev = useCallback(() => {
    setFocusedKey(null);
    setAnchor((current) =>
      mode === "week"
        ? addDays(current, -7)
        : new Date(current.getFullYear(), current.getMonth() - 1, 1)
    );
  }, [mode]);

  const goNext = useCallback(() => {
    setFocusedKey(null);
    setAnchor((current) =>
      mode === "week"
        ? addDays(current, 7)
        : new Date(current.getFullYear(), current.getMonth() + 1, 1)
    );
  }, [mode]);

  const goToday = useCallback(() => {
    setFocusedKey(null);
    setAnchor(startOfToday());
  }, []);

  const focusDay = useCallback((date: Date) => {
    setChosenMode("week");
    setAnchor(startOfDay(date));
    setFocusedKey(toDateKey(date));
  }, []);

  const isTodayInView = useMemo(
    () =>
      rollingWeek && mode === "week"
        ? weekDays[0]?.isToday ?? false
        : periodDays.some((day) => day.isToday),
    [mode, periodDays, rollingWeek, weekDays]
  );

  return {
    mode,
    setMode,
    anchor,
    weekDays,
    monthWeeks,
    weekdayLabels,
    periodLabel: isDayKnown ? periodLabel : "",
    periodEventCount,
    nextReleaseDate,
    goToNextRelease,
    upcomingCount,
    totalCount: events.length,
    savedCount,
    isReady,
    canShowHint: canShowHint && events.length > 0 && periodEventCount === 0,
    isTodayInView,
    goPrev,
    goNext,
    goToday,
    focusDay,
    focusedKey,
    premieres,
  };
}
