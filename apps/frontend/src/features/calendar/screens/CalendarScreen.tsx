"use client";

import { useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ListType } from "../../../shared/types/releases";
import { useAuth } from "../../../shared/state/auth";
import { useReminder } from "../../saved/components/ReminderAction";
import { Header } from "../../../widgets/Header";
import { ListPickerModal } from "../../../widgets/ListPickerModal";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import {
  isSubscription,
  useCalendarReleases,
  type CalendarEvent,
  type CalendarView,
} from "../hooks/useCalendarReleases";
import { CalendarAgendaView } from "../components/CalendarAgendaView";
import { CalendarMonthView } from "../components/CalendarMonthView";
import { CalendarWeekView } from "../components/CalendarWeekView";
import type { Reminder } from "../components/RemindButton";
import { parseLocalDay, toDateKey } from "../utils/localDay";

export function getReleaseCountLabel(count: number): string {
  const absCount = Math.abs(Math.trunc(count));
  const mod100 = absCount % 100;
  if (mod100 >= 11 && mod100 <= 14) {
    return "релізів";
  }
  const mod10 = absCount % 10;
  if (mod10 === 1) {
    return "реліз";
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return "релізи";
  }
  return "релізів";
}

// Below this width the grid cells are too small to use, so the days are a list.
const PHONE_QUERY = "(max-width: 620px)";
const subscribeToWidth = (onChange: () => void) => {
  const query = window.matchMedia?.(PHONE_QUERY);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
};
const isPhoneWidth = () => window.matchMedia?.(PHONE_QUERY).matches ?? false;
const isPhoneOnServer = () => false;

function Notice({
  title,
  text,
  children,
}: {
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  return (
    <div className="calendar-empty">
      <h2>{title}</h2>
      {text ? <p>{text}</p> : null}
      {children}
    </div>
  );
}

function RetryButton({
  isRetrying,
  onRetry,
}: {
  isRetrying: boolean;
  onRetry: () => void;
}) {
  // Not `disabled`: that would drop the keyboard focus in the middle of a retry.
  return (
    <button
      type="button"
      className="calendar-retry"
      aria-disabled={isRetrying || undefined}
      onClick={() => {
        if (!isRetrying) onRetry();
      }}
    >
      {isRetrying ? "Пробуємо…" : "Спробувати ще"}
    </button>
  );
}

export function CalendarScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, isLoading: isAuthLoading } = useAuth();
  const {
    saved,
    savedCount,
    isReady: isListReady,
    isSavedLoaded,
    savedError,
    isSavedRetrying,
    retrySaved,
    getListTypes,
    getSavedItem,
    setSuggestionLists,
  } = useSavedReleases();
  const listState = savedError
    ? "error"
    : isListReady && isSavedLoaded
      ? "ready"
      : "loading";

  // The default is chosen once: a first «Нагадати» must not switch the view.
  const [initialView, setInitialView] = useState<CalendarView>();
  let defaultView = initialView;
  if (!defaultView) {
    if (!user) {
      if (!isAuthLoading) defaultView = "all";
    } else if (listState !== "loading") {
      defaultView =
        listState === "ready" && saved.some(isSubscription) ? "my" : "all";
    }
    if (defaultView) setInitialView(defaultView);
  }
  const asked = searchParams.get("view");
  const view: CalendarView | undefined =
    asked === "all" || asked === "my" ? asked : defaultView;

  const isPhone = useSyncExternalStore(
    subscribeToWidth,
    isPhoneWidth,
    isPhoneOnServer
  );
  const {
    mode,
    setMode,
    weekDays,
    monthWeeks,
    weekdayLabels,
    periodLabel,
    periodEventCount,
    nextReleaseDate,
    goToNextRelease,
    upcomingCount,
    totalCount,
    canShowHint,
    isTodayInView,
    goPrev,
    goNext,
    goToday,
    focusDay,
    focusedKey,
    premieres,
  } = useCalendarReleases(view ?? "my", isPhone ? "week" : "month", isPhone);

  const choose = (next: CalendarView) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", next);
    router.replace(`/calendar?${params}`, { scroll: false });
  };

  // Where focus goes when the control that had it is gone.
  const resultsRef = useRef<HTMLDivElement>(null);
  const retry = async (run: () => Promise<boolean>) => {
    if (await run()) resultsRef.current?.focus({ preventScroll: true });
  };
  const retryList = () => retry(async () => (await retrySaved()).isSuccess);
  const retryPremieres = () => retry(premieres.retry);

  const [picking, setPicking] = useState<CalendarEvent | null>(null);
  const wasPicking = useRef(false);
  useEffect(() => {
    // The row whose button opened the lists may have left the view.
    if (!picking && wasPicking.current && document.activeElement === document.body) {
      resultsRef.current?.focus({ preventScroll: true });
    }
    wasPicking.current = picking !== null;
  }, [picking]);

  const today = toDateKey(new Date());
  const toSuggestion = (event: CalendarEvent) => ({
    id: event.tmdbId ?? 0,
    mediaType: event.mediaType,
    title: event.title,
    posterUrl: event.posterUrl,
  });
  const { toggle, feedback } = useReminder(user?.id);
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
    canRemind: isSavedLoaded && !savedError,
    onRemind: (event) => toggle(
      toSuggestion(event),
      getListTypes(toSuggestion(event)),
      (next) => saveLists(event, next),
      () => setPicking(event),
    ),
  };

  const days =
    mode === "week"
      ? weekDays
      : monthWeeks.flat().filter((day) => day.isCurrentMonth);
  const grid = isPhone ? (
    <CalendarAgendaView
      days={days}
      focusedKey={focusedKey}
      reminder={reminder}
    />
  ) : mode === "week" ? (
    <CalendarWeekView days={weekDays} reminder={reminder} />
  ) : (
    <CalendarMonthView
      weeks={monthWeeks}
      weekdayLabels={weekdayLabels}
      onSelectDay={focusDay}
      reminder={reminder}
    />
  );

  const showsCount =
    view === "my"
      ? listState === "ready"
      : view === "all" &&
        premieres.state === "ready" &&
        !premieres.partial &&
        periodEventCount > 0;

  let body: ReactNode;
  if (!view || (view === "my" && listState === "loading")) {
    body = (
      <div className="calendar-empty" role="status">
        <p>{view ? "Завантажуємо твій список…" : "Завантажуємо календар…"}</p>
      </div>
    );
  } else if (view === "my") {
    if (listState === "error") {
      body = (
        <Notice title="Не вдалося завантажити твій список">
          <RetryButton isRetrying={isSavedRetrying} onRetry={retryList} />
        </Notice>
      );
    } else if (totalCount === 0) {
      body = (
        <Notice
          title="Календар поки порожній"
          text="Натисни «Нагадати» біля прем’єри, і її дата зʼявиться тут."
        >
          <button type="button" onClick={() => choose("all")}>
            Показати всі прем&apos;єри
          </button>
        </Notice>
      );
    } else {
      body = grid;
    }
  } else if (premieres.state === "loading") {
    body = (
      <div className="calendar-empty" role="status">
        <p>Завантажуємо прем&apos;єри…</p>
      </div>
    );
  } else if (premieres.state === "error") {
    body = (
      <Notice title="Не вдалося завантажити прем’єри">
        <RetryButton
          isRetrying={premieres.isFetching}
          onRetry={retryPremieres}
        />
      </Notice>
    );
  } else if (premieres.state === "unavailable") {
    body = (
      <Notice
        title="Список прем’єр поки недоступний"
        text="Твої підписки працюють, як і раніше."
      >
        <button type="button" onClick={() => choose("my")}>
          Показати мої
        </button>
      </Notice>
    );
  } else if (premieres.state === "outside") {
    body = (
      <Notice
        title="Прем’єр за цей період не показуємо"
        text="Вони є лише за останні два місяці та на рік уперед."
      />
    );
  } else {
    body = (
      <>
        {premieres.partial ? (
          <div className="calendar-note">
            <span>Показано не все.</span>
            <RetryButton
              isRetrying={premieres.isFetching}
              onRetry={retryPremieres}
            />
          </div>
        ) : periodEventCount === 0 ? (
          <p className="calendar-note">
            У цьому періоді прем&apos;єр не знайдено.
          </p>
        ) : null}
        {premieres.clipped ? (
          <p className="calendar-note">
            Частина цього періоду надто далеко: прем&apos;єри показуємо лише за
            останні два місяці та на рік уперед.
          </p>
        ) : null}
        {savedError ? (
          <div className="calendar-note">
            <span>
              Не вдалося завантажити твій список, тому «Нагадати» поки
              недоступне.
            </span>
            <RetryButton isRetrying={isSavedRetrying} onRetry={retryList} />
          </div>
        ) : null}
        {grid}
      </>
    );
  }

  return (
    <main className="page page--calendar">
      <Header
        savedCount={savedCount}
      />

      <section className="calendar">
        <div className="calendar-hero">
          <div className="calendar-hero-copy">
            <p className="eyebrow">Премʼєри</p>
            {view === "my" ? (
              <>
                <h1>Мої підписки за датами</h1>
                <p>
                  <span className="calendar-hero-lead--desktop">
                    Усе, за чим ти стежиш, розкладено по днях — щоб не пропустити
                    жодної прем&apos;єри чи нової серії.
                  </span>
                  <span className="calendar-hero-lead--phone">
                    Усе, за чим ти стежиш, по днях.
                  </span>
                </p>
              </>
            ) : (
              <>
                <h1>Прем&apos;єри за датами</h1>
                <p>
                  <span className="calendar-hero-lead--desktop">
                    Нові фільми, серіали та сезони по днях. Натисни «Нагадати»,
                    щоб не пропустити своє.
                  </span>
                  <span className="calendar-hero-lead--phone">
                    Тисни «Нагадати» — не пропустиш.
                  </span>
                </p>
              </>
            )}
          </div>
          {view === "my" ? (
            <div className="calendar-hero-side">
              <div className="calendar-stat">
                <strong>{upcomingCount}</strong>
                <span>попереду</span>
              </div>
              <div className="calendar-stat">
                <strong>{totalCount}</strong>
                <span>усього з датою</span>
              </div>
            </div>
          ) : null}
        </div>

        <div
          className="calendar-mode calendar-view"
          role="group"
          aria-label="Чиї релізи показувати"
        >
          {(["all", "my"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={view === option}
              className={`calendar-mode-btn${view === option ? " active" : ""}`}
              onClick={() => choose(option)}
            >
              {option === "all" ? "Усі прем’єри" : "Мої"}
            </button>
          ))}
        </div>

        <div className="calendar-toolbar">
          <div className="calendar-nav">
            <button
              type="button"
              className="calendar-nav-btn"
              onClick={goPrev}
              aria-label="Попередній період"
            >
              ‹
            </button>
            <span className="calendar-period">{periodLabel}</span>
            <button
              type="button"
              className="calendar-nav-btn"
              onClick={goNext}
              aria-label="Наступний період"
            >
              ›
            </button>
            <button
              type="button"
              className="calendar-today-btn"
              onClick={goToday}
              disabled={isTodayInView}
            >
              Сьогодні
            </button>
          </div>

          <div className="calendar-mode" role="tablist" aria-label="Режим перегляду">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "week"}
              className={`calendar-mode-btn${mode === "week" ? " active" : ""}`}
              onClick={() => setMode("week")}
            >
              Тиждень
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "month"}
              className={`calendar-mode-btn${mode === "month" ? " active" : ""}`}
              onClick={() => setMode("month")}
            >
              Місяць
            </button>
          </div>
        </div>

        {showsCount ? (
          <p className="calendar-summary">
            {periodEventCount} {getReleaseCountLabel(periodEventCount)} у цьому
            періоді
          </p>
        ) : null}

        {view === "my" && listState === "ready" && canShowHint && (
          <div className="calendar-release-hint">
            {nextReleaseDate ? (
              <>
                <span>
                  Найближчий реліз:{" "}
                  {nextReleaseDate.toLocaleDateString("uk-UA", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  }).replace(/\s*р\.$/, "")}
                </span>
                <button
                  type="button"
                  className="calendar-today-btn"
                  onClick={goToNextRelease}
                >
                  Перейти
                </button>
              </>
            ) : (
              "Попереду релізів поки немає"
            )}
          </div>
        )}

        <div className="calendar-results" ref={resultsRef} tabIndex={-1}>
          {body}
        </div>
      </section>

      {feedback}
      <div className="calendar-picker">
        <ListPickerModal
          modal
          subject={picking?.title}
          note="Сповіщення про вихід приходять лише для списку «Підписка»."
          isOpen={picking !== null}
          selected={picking ? reminder.listsOf(picking) : []}
          onClose={() => setPicking(null)}
          onChange={(next) => picking && saveLists(picking, next)}
        />
      </div>
    </main>
  );
}
