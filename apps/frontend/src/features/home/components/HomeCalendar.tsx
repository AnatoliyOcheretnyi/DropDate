"use client";
import { MovieInfoButton } from "../../../shared/ui/MovieInfoButton";

import Link from "next/link";
import { useRef } from "react";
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

function RetryButton({
  isRetrying,
  onRetry,
}: {
  isRetrying: boolean;
  onRetry: () => void;
}) {
  return (
    <button
      type="button"
      className="calendar-home__retry"
      aria-disabled={isRetrying || undefined}
      onClick={() => {
        if (!isRetrying) onRetry();
      }}
    >
      {isRetrying ? "Пробуємо…" : "Спробувати ще"}
    </button>
  );
}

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
          // The empty day keeps its column and stays quiet: seven captions
          // saying the same thing would read as a broken week.
          <div className="calendar-home__empty">
            <Icon name="moon" size={18} />
            <span className="visually-hidden">Порожньо</span>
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
                  {event.season && event.season > 1
                    ? `СЕЗОН ${event.season}`
                    : event.isSeries
                      ? "СЕРІАЛ"
                      : "ФІЛЬМ"}
                </span>
                {event.isOwn ? (
                  <span className="calendar-home__event-own">
                    У твоєму списку
                  </span>
                ) : null}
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
                      aria-label={
                        event.isOwn
                          ? `${event.title}, у твоєму списку`
                          : event.title
                      }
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
  const {
    days,
    trackedCount,
    nearestRelease,
    isReady,
    savedError,
    isSavedRetrying,
    retrySaved,
    premieres,
  } = useWeekAhead();
  // A guest's saves are tracked too, and are listed in the same place.
  const hasList = isSignedIn || trackedCount > 0;
  const tracked = new Intl.PluralRules("uk").select(trackedCount) === "one"
    ? "фільмом чи серіалом"
    : "фільмами чи серіалами";

  const nearest = nearestLabel(nearestRelease);
  const showsPremieres = premieres?.state === "ready" &&
    days.some((day) => day.events.length > 0);

  // Where focus goes when a retry button is gone.
  const weekRef = useRef<HTMLDivElement>(null);
  const retry = async (run: () => Promise<boolean>) => {
    if (await run()) weekRef.current?.focus();
  };

  // One message for a week with nothing in it, worded by what is really known.
  const isEmptyWeek = days.every((day) => day.events.length === 0);
  let emptyMessage: string | null = null;
  if (isEmptyWeek && premieres) {
    if (premieres.state === "ready") {
      emptyMessage = premieres.partial
        ? "Список прем’єр поки неповний"
        : "Прем’єр на цей тиждень не знайдено";
    } else if (premieres.state === "unavailable") {
      emptyMessage =
        trackedCount > 0
          ? "У твоєму списку цього тижня релізів немає"
          : "Список прем’єр поки недоступний";
    } else if (premieres.state === "error") {
      emptyMessage = "Не вдалося завантажити прем’єри";
    }
  }
  const canRetryPremieres =
    premieres?.state === "error" || Boolean(premieres?.partial);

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
            {savedError
              ? "Не вдалося завантажити твій список"
              : trackedCount > 0
                ? `Ти стежиш за ${trackedCount} ${tracked}${
                    nearest ? ` — найближчий реліз ${nearest}` : ""
                  }${showsPremieres ? ". Нижче — прем’єри тижня" : ""}`
                : isReady
                  ? showsPremieres
                    ? "Ти ще ні за чим не стежиш — нижче прем’єри тижня"
                    : "Ти ще ні за чим не стежиш — додай фільм чи серіал, і реліз зʼявиться тут"
                  : "Тут зʼявляться релізи фільмів і серіалів, за якими ти стежиш"}
          </p>
          {savedError ? (
            <RetryButton
              isRetrying={isSavedRetrying}
              onRetry={() => retry(async () => (await retrySaved()).isSuccess)}
            />
          ) : null}
          <Link href={hasList ? "/saved" : "/calendar"} className="calendar-home__strip-link">
            <span>{hasList ? "Мій список" : "Календар"}</span>
            <Icon name="arrow-right" size={15} />
          </Link>
        </div>

        {premieres?.state === "loading" && isEmptyWeek ? (
          <p className="calendar-home__status" role="status">
            Завантажуємо прем&apos;єри…
          </p>
        ) : null}

        <div ref={weekRef} tabIndex={-1}>
          {emptyMessage || (canRetryPremieres && premieres) ? (
            <div className="calendar-home__status">
              <span>{emptyMessage ?? "Показано не все."}</span>
              {canRetryPremieres && premieres ? (
                <RetryButton
                  isRetrying={premieres.isFetching}
                  onRetry={() => retry(premieres.retry)}
                />
              ) : null}
            </div>
          ) : null}
          {emptyMessage ? null : (
            <div className="calendar-home__week">
              {days.map((day) => (
                <DayColumn key={day.dateKey} day={day} />
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
