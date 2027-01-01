"use client";

import { ReminderAction } from "../../saved/components/ReminderAction";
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
  // What is already out cannot be reminded of; a reminder set before can go.
  if (event.status === "released" && !lists.includes("follow")) return null;
  return (
    <ReminderAction
      className="calendar-remind"
      title={event.title}
      lists={lists}
      ready={reminder.canRemind}
      onClick={() => reminder.onRemind(event)}
    />
  );
}
