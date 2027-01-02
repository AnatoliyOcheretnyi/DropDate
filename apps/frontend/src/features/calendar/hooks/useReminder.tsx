"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useAuth } from "../../../shared/state/auth";
import type { ListType } from "../../../shared/types/releases";
import { ListPickerModal } from "../../../widgets/ListPickerModal";
import type { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { useReminder as usePressReminder } from "../../saved/components/ReminderAction";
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
 * «Нагадати» on a release: what `RemindButton` needs, and the notice and the
 * list picker that follow a press, which the screen renders once.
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
  const { user } = useAuth();
  const { toggle, feedback } = usePressReminder(user?.id);
  const saveLists = (event: CalendarEvent, next: ListType[]) => {
    if (!event.tmdbId) return;
    const suggestion = toSuggestion(event);
    const known = getSavedItem(suggestion);
    const knownDay = parseLocalDay(known?.nextRelease);
    // A title already saved keeps its date while that is still ahead;
    // a past one, say of the last season, gives way to this premiere.
    const keepsDate =
      known &&
      (event.status !== "upcoming" ||
        (knownDay !== null && toDateKey(knownDay) >= today));
    return setSuggestionLists(
      suggestion,
      next,
      keepsDate
        ? null
        : {
            title: event.title,
            type: event.type,
            nextRelease: event.dateKey,
            source: "tmdb",
            posterUrl: event.posterUrl,
            backdropUrl: event.backdropUrl,
            status: event.status,
          }
    );
  };
  const reminder: Reminder = {
    listsOf: (event) => getListTypes(toSuggestion(event)),
    canRemind: isSavedLoaded,
    onRemind: (event) =>
      toggle(
        toSuggestion(event),
        getListTypes(toSuggestion(event)),
        (next) => saveLists(event, next),
        () => setPicking(event),
      ),
  };

  const picker = (
    <>
      {feedback}
      <div className="calendar-picker">
      <ListPickerModal
        modal
        subject={picking?.title}
        note={
          user
            ? "Нагадування під дзвіночком буде лише для списку «Підписка»."
            : "З акаунтом нагадування під дзвіночком буде лише для списку «Підписка»."
        }
        isOpen={picking !== null}
        selected={picking ? reminder.listsOf(picking) : []}
        onClose={() => setPicking(null)}
        onChange={(next) => picking && saveLists(picking, next)}
      />
      </div>
    </>
  );

  return { reminder, picker };
}
