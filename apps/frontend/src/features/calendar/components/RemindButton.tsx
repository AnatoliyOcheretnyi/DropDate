"use client";

import { copy } from "../../../shared/lib/strings";
import type { ListType } from "../../../shared/types/releases";
import type { CalendarEvent } from "../hooks/useCalendarReleases";

export type Reminder = {
  listsOf: (event: CalendarEvent) => ListType[];
  /** False until the saved lists are known: a click could not be applied. */
  canRemind: boolean;
  onRemind: (event: CalendarEvent) => void;
};

/** Is the title one the person is waiting for. */
export const isOwn = (lists: ListType[]) =>
  lists.includes("follow") || lists.includes("watchlist");

export function kindLabel(event: CalendarEvent) {
  if (event.mediaType === "movie") return "Фільм";
  return event.season && event.season > 1 ? `Сезон ${event.season}` : "Серіал";
}

export function RemindButton({
  event,
  reminder,
}: {
  event: CalendarEvent;
  reminder: Reminder;
}) {
  // Without a TMDB id there is nothing to put in a list.
  if (!event.tmdbId) return null;
  const lists = reminder.listsOf(event);
  const text = lists.length ? `Списки · ${lists.length}` : "Нагадати";
  // The name starts with what is on the button and says which title it is for.
  const name = lists.length
    ? `${text}: ${lists.map((list) => copy.lists[list]).join(", ")}. ${event.title}`
    : `${text}: ${event.title}`;
  return (
    <button
      type="button"
      className={`calendar-remind${lists.length ? " is-saved" : ""}`}
      aria-haspopup="dialog"
      aria-label={name}
      disabled={!reminder.canRemind}
      data-saved-wait={!reminder.canRemind || undefined}
      onClick={() => reminder.onRemind(event)}
    >
      {text}
    </button>
  );
}
