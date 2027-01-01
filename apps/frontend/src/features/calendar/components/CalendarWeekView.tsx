"use client";

import type { CalendarDay } from "../hooks/useCalendarReleases";
import { CalendarEventCard } from "./CalendarEventCard";
import { isOwn, RemindButton, type Reminder } from "./RemindButton";

type Props = {
  days: CalendarDay[];
  reminder: Reminder;
};

export function CalendarWeekView({ days, reminder }: Props) {
  return (
    <div className="calendar-week">
      {days.map((day) => {
        const columnClass = [
          "calendar-week-column",
          day.isToday ? "is-today" : "",
          day.isPast ? "is-past" : "",
          day.events.length > 0 ? "has-events" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          <div key={day.dateKey} className={columnClass}>
            <div className="calendar-week-head">
              <span className="calendar-week-weekday">{day.weekdayLabel}</span>
              <span className="calendar-week-day">{day.dayNumber}</span>
            </div>
            <div className="calendar-week-events">
              {day.events.length === 0 ? (
                <span className="calendar-week-empty">
                  <span aria-hidden="true">·</span>
                  <span className="visually-hidden">Порожньо</span>
                </span>
              ) : (
                day.events.map((event) => (
                  <div key={event.id} className="calendar-week-item">
                    <CalendarEventCard
                      event={event}
                      own={isOwn(reminder.listsOf(event))}
                    />
                    <RemindButton event={event} reminder={reminder} />
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
