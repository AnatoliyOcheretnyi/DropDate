"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { ListPickerModal } from "../../../widgets/ListPickerModal";
import type { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import type { Reminder } from "../components/RemindButton";
import { parseLocalDay, toDateKey } from "../utils/localDay";
import type { CalendarEvent } from "./useCalendarReleases";

type Saved = Pick<
  ReturnType<typeof useSavedReleases>,
  "getListTypes" | "getSavedItem" | "setSuggestionLists" | "isSavedLoaded"
>;

const toSuggestion = (event: CalendarEvent) => ({
  id: event.tmdbId ?? 0,
  mediaType: event.mediaType,
  title: event.title,
  posterUrl: event.posterUrl,
});

/**
 * «Нагадати» on a release: what `RemindButton` needs, and the list picker it
 * opens, which the screen renders once.
 */
export function useReminder(
  { getListTypes, getSavedItem, setSuggestionLists, isSavedLoaded }: Saved,
  /** Takes focus when the button that opened the lists is gone. */
  fallbackRef: RefObject<HTMLElement>,
) {
  const [picking, setPicking] = useState<CalendarEvent | null>(null);
  const wasPicking = useRef(false);
  useEffect(() => {
    // The row whose button opened the lists may have left the view.
    if (!picking && wasPicking.current && document.activeElement === document.body) {
      fallbackRef.current?.focus({ preventScroll: true });
    }
    wasPicking.current = picking !== null;
  }, [picking, fallbackRef]);

  const today = toDateKey(new Date());
  const reminder: Reminder = {
    listsOf: (event) => getListTypes(toSuggestion(event)),
    canRemind: isSavedLoaded,
    onRemind: setPicking,
  };

  const picker = (
    <div className="calendar-picker">
      <ListPickerModal
        modal
        subject={picking?.title}
        note="Сповіщення про вихід приходять лише для списку «Підписка»."
        isOpen={picking !== null}
        selected={picking ? reminder.listsOf(picking) : []}
        onClose={() => setPicking(null)}
        onChange={(next) => {
          if (!picking?.tmdbId) return;
          const suggestion = toSuggestion(picking);
          const known = getSavedItem(suggestion);
          const knownDay = parseLocalDay(known?.nextRelease);
          // A title already saved keeps its date while that is still ahead;
          // a past one, say of the last season, gives way to this premiere.
          const keepsDate =
            known &&
            (picking.status !== "upcoming" ||
              (knownDay !== null && toDateKey(knownDay) >= today));
          setSuggestionLists(
            suggestion,
            next,
            keepsDate
              ? null
              : {
                  title: picking.title,
                  type: picking.type,
                  nextRelease: picking.dateKey,
                  source: "tmdb",
                  posterUrl: picking.posterUrl,
                  backdropUrl: picking.backdropUrl,
                  status: picking.status,
                }
          );
        }}
      />
    </div>
  );

  return { reminder, picker };
}
