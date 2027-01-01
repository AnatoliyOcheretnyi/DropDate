"use client";

import Link from "next/link";
import { CoverImage } from "../../../shared/ui/CoverImage";
import type {
  CalendarDay,
  CalendarEvent,
} from "../hooks/useCalendarReleases";
import { isOwn, kindLabel, RemindButton, type Reminder } from "./RemindButton";

type Props = {
  days: CalendarDay[];
  focusedKey: string | null;
  reminder: Reminder;
};

// Apart on purpose: together with a date the weekday comes out in the
// accusative, «суботу, 16 січня».
const WEEKDAY_FMT = new Intl.DateTimeFormat("uk-UA", { weekday: "long" });
const DAY_FMT = new Intl.DateTimeFormat("uk-UA", {
  day: "numeric",
  month: "long",
});

function Row({
  event,
  reminder,
}: {
  event: CalendarEvent;
  reminder: Reminder;
}) {
  const image = event.posterUrl || event.backdropUrl;
  const own = isOwn(reminder.listsOf(event));
  return (
    <li className={`calendar-row${own ? " is-own" : ""}`}>
      <Link
        className="calendar-row__link"
        href={
          event.tmdbId
            ? `/title/${event.mediaType}/${event.tmdbId}`
            : `/search?query=${encodeURIComponent(event.title)}`
        }
      >
        <span className="calendar-row__poster" aria-hidden="true">
          {image ? (
            <CoverImage src={image} alt="" sizes="64px" ariaHidden />
          ) : (
            <span>{event.title.slice(0, 1)}</span>
          )}
        </span>
        <span className="calendar-row__body">
          <span className="calendar-row__title">{event.title}</span>
          <span className="calendar-row__kind">{kindLabel(event)}</span>
          {own ? (
            <span className="calendar-own">У твоєму списку</span>
          ) : null}
        </span>
      </Link>
      <RemindButton event={event} reminder={reminder} />
    </li>
  );
}

/** The phone view: only the days that have something, and today. */
export function CalendarAgendaView({ days, focusedKey, reminder }: Props) {
  const shown = days.filter(
    (day) => day.events.length > 0 || day.isToday || day.dateKey === focusedKey
  );
  // Near the end of a month today would otherwise be a long scroll away.
  const todayIndex = shown.findIndex((day) => day.isToday);
  const earlier = todayIndex > 0 ? shown.slice(0, todayIndex) : [];
  const rest = shown.slice(earlier.length);

  const section = (day: CalendarDay) => (
    <section
      key={day.dateKey}
      className={`calendar-agenda__day${day.isToday ? " is-today" : ""}`}
    >
      <h2>
        {day.isToday ? "Сьогодні, " : ""}
        {`${WEEKDAY_FMT.format(day.date)}, ${DAY_FMT.format(day.date)}`}
      </h2>
      {day.events.length === 0 ? (
        <p className="calendar-agenda__none">
          {day.isToday
            ? "Сьогодні тут тихо"
            : "Цього дня нічого не заплановано"}
        </p>
      ) : (
        <ul>
          {day.events.map((event) => (
            <Row key={event.id} event={event} reminder={reminder} />
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="calendar-agenda">
      {earlier.length > 0 ? (
        <details className="calendar-agenda__earlier">
          <summary>Попередні дні</summary>
          {earlier.map(section)}
        </details>
      ) : null}
      {rest.map(section)}
    </div>
  );
}
