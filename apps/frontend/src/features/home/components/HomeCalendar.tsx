"use client";
import { MovieInfoButton } from "../../../shared/ui/MovieInfoButton";

import Link from "next/link";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { Icon } from "../../../shared/ui/Icon";
import { useWeekAhead, type WeekDay } from "../hooks/useWeekAhead";

type Props = {
  isSignedIn: boolean;
};

const RELATIVE_FMT = new Intl.RelativeTimeFormat("uk-UA", { numeric: "auto" });

const daysBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / 86400000);

/** "вже завтра" / "за 4 дні" — never a bare date, which reads as a deadline. */
const nearestLabel = (nearest: Date | null) => {
  if (!nearest) {
    return null;
  }
  const today = new Date();
  const diff = daysBetween(
    new Date(today.getFullYear(), today.getMonth(), today.getDate()),
    nearest
  );
  if (diff <= 0) {
    return "сьогодні";
  }
  return RELATIVE_FMT.format(diff, "day");
};

function DayColumn({ day }: { day: WeekDay }) {
  return (
    <div className={`calendar-home__day${day.isToday ? " is-today" : ""}`}>
      <div className="calendar-home__day-head">
        <span className="calendar-home__weekday">
          {day.isToday ? "СЬОГОДНІ" : day.weekdayLabel}
        </span>
        <strong className="calendar-home__date">{day.dayLabel}</strong>
      </div>

      <div className="calendar-home__events">
        {day.events.length === 0 ? (
          // The empty day is part of the design, not a gap to hide: a week with
          // nothing coming should look calm rather than broken.
          <div className="calendar-home__empty">
            <Icon name="moon" size={18} />
            <span>Релізів немає</span>
          </div>
        ) : (
          day.events.map((event) => {
            const content = (
              <>
                <span className="calendar-home__event-media" aria-hidden="true">
                  {event.backdropUrl || event.posterUrl ? (
                    <CoverImage
                      src={event.backdropUrl || event.posterUrl || ""}
                      alt=""
                      sizes="200px"
                      ariaHidden
                    />
                  ) : null}
                </span>
                <span className="calendar-home__event-title">{event.title}</span>
                <span className="calendar-home__event-meta">
                  {event.isSeries ? "СЕРІАЛ" : "ФІЛЬМ"}
                </span>
              </>
            );
            return (
              <div
                key={event.id}
                className="movie-card-surface calendar-home__event"
              >
                {event.tmdbId && event.mediaType ? (
                  <>
                    <Link
                      className="calendar-home__event-link"
                      href={`/title/${event.mediaType}/${event.tmdbId}`}
                      aria-label={event.title}
                    >
                      {content}
                    </Link>
                    <MovieInfoButton
                      tmdbId={event.tmdbId}
                      mediaType={event.mediaType}
                      title={event.title}
                    />
                  </>
                ) : (
                  content
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function HomeCalendar({ isSignedIn }: Props) {
  const { days, trackedCount, nearestRelease, isReady } = useWeekAhead();
  // A guest's saves are tracked too, and are listed in the same place.
  const hasList = isSignedIn || trackedCount > 0;
  const tracked = new Intl.PluralRules("uk").select(trackedCount) === "one"
    ? "тайтлом"
    : "тайтлами";

  const nearest = nearestLabel(nearestRelease);

  return (
    <section className="calendar-home trend-bleed" aria-labelledby="calendar-home-title">
      <div className="trend-inner">
        <header className="calendar-home__head">
          <div>
            <p className="calendar-strip__kicker">КАЛЕНДАР РЕЛІЗІВ</p>
            <h2 id="calendar-home-title" className="calendar-home__title">
              Що виходить цього тижня
            </h2>
          </div>
          <Link href="/calendar" className="calendar-home__all">
            <span>Весь календар</span>
            <Icon name="calendar-days" size={16} />
          </Link>
        </header>

        <div className="calendar-home__strip">
          <span className="calendar-home__strip-icon" aria-hidden="true">
            <Icon name="bookmark-check" size={17} />
          </span>
          <p>
            {trackedCount > 0
              ? `Ти стежиш за ${trackedCount} ${tracked}${
                  nearest ? ` — найближчий реліз ${nearest}` : ""
                }`
              : isReady
                ? "Ти ще ні за чим не стежиш — додай фільм чи серіал, і реліз зʼявиться тут"
                : "Тут зʼявляться релізи фільмів і серіалів, за якими ти стежиш"}
          </p>
          <Link href={hasList ? "/saved" : "/calendar"} className="calendar-home__strip-link">
            <span>{hasList ? "Мій список" : "Календар"}</span>
            <Icon name="arrow-right" size={15} />
          </Link>
        </div>

        <div className="calendar-home__week">
          {days.map((day) => (
            <DayColumn key={day.dateKey} day={day} />
          ))}
        </div>
      </div>
    </section>
  );
}
