"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import type { Suggestion } from "../../../shared/lib/release";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { AuthModal } from "../../../widgets/AuthModal";
import { premiereRange, type Premiere } from "../../calendar/api/premieres";
import { kindLabel, RemindButton } from "../../calendar/components/RemindButton";
import { toPremiereEvent } from "../../calendar/hooks/useCalendarReleases";
import { usePremieres } from "../../calendar/hooks/usePremieres";
import { useReminder } from "../../calendar/hooks/useReminder";
import { addDays, toDateKey } from "../../calendar/utils/localDay";
import { fetchFrameOfTheDay } from "../../games/api/games";
import { BLUR, ZOOM } from "../../games/frameRules";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { TastePicker } from "./TastePicker";
import { TopTen } from "./TopTen";

const ROWS = 5;
/** The longest period the server answers for, counting today. */
const DAYS = 45;

const MOODS = [
  { id: "cozy", label: "Спокійно" },
  { id: "lift", label: "Посміятись" },
  { id: "scary", label: "Полоскотати нерви" },
  { id: "adrenaline", label: "Адреналін" },
  { id: "cry", label: "Розчулитись" },
  { id: "think", label: "Подумати" },
];

const ACCOUNT_POINTS = [
  {
    title: "Нагадування про вихід",
    text: "Додай фільм чи серіал у «Підписку», і коли він вийде, нагадування з’явиться під дзвіночком на сайті.",
  },
  {
    title: "Список на всіх пристроях",
    text: "Збережене на телефоні буде й на компʼютері.",
  },
  {
    title: "Підбірки під твій смак",
    text: "Оцінюй переглянуте, і поради ставатимуть ближчими до того, що ти любиш.",
  },
];

const MONTH = new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long" });
const monthOf = (date: Date) =>
  MONTH.formatToParts(date).find((part) => part.type === "month")?.value;

/**
 * The nearest premieres. The server orders by date, then by popularity, so the
 * best known one of each day comes first; the rest only fill up a short list.
 */
const nearest = (items: Premiere[], today: Date) => {
  const first = toDateKey(today);
  const ahead = items
    .map((item) => toPremiereEvent(item, today))
    .filter((event) => event.dateKey >= first);
  const leads = ahead.filter((event, i) => event.dateKey !== ahead[i - 1]?.dateKey);
  const rest = ahead.filter((event) => !leads.includes(event));
  const chosen = new Set([...leads, ...rest].slice(0, ROWS));
  return ahead.filter((event) => chosen.has(event));
};

function NearestPremieres() {
  const [today] = useState(() => new Date());
  const premieres = usePremieres(
    premiereRange(today, addDays(today, DAYS - 1), today),
    true,
  );
  const saved = useSavedReleases();
  const listRef = useRef<HTMLDivElement>(null);
  const { reminder, picker } = useReminder(saved, listRef);
  const rows = nearest(premieres.items ?? [], today);

  const retry = async () => {
    // The button goes away with a good answer.
    if (await premieres.retry()) listRef.current?.focus({ preventScroll: true });
  };
  const retryButton = (
    // Not `disabled`: that would drop the keyboard focus in the middle of a retry.
    <button
      type="button"
      className="guest-home__button"
      aria-disabled={premieres.isFetching || undefined}
      onClick={() => {
        if (!premieres.isFetching) void retry();
      }}
    >
      {premieres.isFetching ? "Пробуємо…" : "Спробувати ще"}
    </button>
  );

  let body;
  if (premieres.state === "loading") {
    body = (
      <p className="guest-home__note guest-home__wait" role="status">
        Завантажуємо прем’єри…
      </p>
    );
  } else if (premieres.state === "error") {
    body = (
      <div className="guest-home__state" role="alert">
        <p>Не вдалося завантажити прем’єри.</p>
        {retryButton}
      </div>
    );
  } else if (premieres.state === "unavailable") {
    body = <p className="guest-home__note">Список прем’єр поки недоступний.</p>;
  } else if (!rows.length) {
    body = premieres.partial ? (
      <div className="guest-home__state">
        <p>Не вдалося отримати всі прем’єри.</p>
        {retryButton}
      </div>
    ) : (
      <p className="guest-home__note">Найближчими тижнями прем’єр не знайдено.</p>
    );
  } else {
    body = (
      <>
        <ul className="guest-home__rows" aria-label="Найближчі прем’єри">
          {rows.map((event) => (
            <li key={event.id} className="guest-home__row">
              <time className="guest-home__date" dateTime={event.dateKey}>
                <strong>{event.date.getDate()}</strong> <span>{monthOf(event.date)}</span>
              </time>
              <span className="guest-home__poster" aria-hidden="true">
                {event.posterUrl ? (
                  <CoverImage src={event.posterUrl} alt="" sizes="48px" ariaHidden />
                ) : (
                  event.title.slice(0, 1)
                )}
              </span>
              <Link
                className="guest-home__title"
                href={`/title/${event.mediaType}/${event.tmdbId}`}
              >
                <strong>{event.title}</strong>
                <span>{kindLabel(event)}</span>
              </Link>
              <RemindButton event={event} reminder={reminder} />
            </li>
          ))}
        </ul>
        {premieres.partial ? (
          <p className="guest-home__note">Список може бути неповним.</p>
        ) : null}
      </>
    );
  }

  return (
    <div className="guest-home__premieres">
      <div ref={listRef} tabIndex={-1}>
        {body}
      </div>
      <Link href="/calendar" className="guest-home__link">
        Весь календар
      </Link>
      {picker}
    </div>
  );
}

function Tonight() {
  const router = useRouter();
  const [phrase, setPhrase] = useState("");
  const [tooShort, setTooShort] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = phrase.trim();
    // The same minimum as on /vibe.
    if (trimmed.length < 3) {
      setTooShort(true);
      inputRef.current?.focus();
      return;
    }
    router.push(`/vibe?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <section className="guest-home__block" aria-labelledby="guest-tonight">
      <h2 id="guest-tonight">Що подивитись сьогодні</h2>
      <ul className="guest-home__moods">
        {MOODS.map((mood) => (
          <li key={mood.id}>
            <Link href={`/mood?mood=${mood.id}`}>{mood.label}</Link>
          </li>
        ))}
      </ul>
      <form className="guest-home__vibe" onSubmit={submit} noValidate>
        <label htmlFor="guest-vibe">Або опиши своїми словами</label>
        <div>
          <input
            ref={inputRef}
            id="guest-vibe"
            name="q"
            type="text"
            value={phrase}
            maxLength={200}
            placeholder="Наприклад: затишний детектив"
            aria-invalid={tooShort || undefined}
            aria-describedby={tooShort ? "guest-vibe-error" : undefined}
            onChange={(event) => {
              setPhrase(event.target.value);
              setTooShort(false);
            }}
          />
          <button type="submit" className="guest-home__button">
            Підібрати
          </button>
        </div>
        {tooShort ? (
          <p id="guest-vibe-error" role="alert">
            Напиши щонайменше 3 символи.
          </p>
        ) : null}
      </form>
    </section>
  );
}

/** Today's frame as the first attempt of the game shows it, and no answer. */
function FrameTeaser() {
  const [isBroken, setBroken] = useState(false);
  const { data } = useQuery({
    // The game changes its film at midnight UTC.
    queryKey: webQueryKeys.frameTeaser(new Date().toISOString().slice(0, 10)),
    queryFn: fetchFrameOfTheDay,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return (
    <section className="guest-home__block" aria-labelledby="guest-frame">
      <h2 id="guest-frame">Кадр дня</h2>
      <p className="guest-home__note">
        Впізнай фільм за кадром. Шість спроб, і з кожною помилкою видно більше.
      </p>
      {data && !isBroken ? (
        <div
          className="framegame__frame guest-home__frame"
          style={
            {
              "--frame-blur": `${BLUR[0]}cqw`,
              "--frame-zoom": ZOOM[0],
            } as React.CSSProperties
          }
        >
          <CoverImage
            src={data.card.backdropUrl}
            alt="Розмитий кадр дня"
            sizes="(max-width: 760px) 100vw, 640px"
            onError={() => setBroken(true)}
          />
        </div>
      ) : null}
      <Link href="/games/frame" className="guest-home__button guest-home__button--main">
        Грати в «Кадр дня»
      </Link>
    </section>
  );
}

function AccountValue() {
  const [isOpen, setOpen] = useState(false);
  return (
    <section className="guest-home__block" aria-labelledby="guest-account">
      <h2 id="guest-account">Що дає акаунт</h2>
      <ul className="guest-home__points">
        {ACCOUNT_POINTS.map((point) => (
          <li key={point.title}>
            <h3>{point.title}</h3>
            <p>{point.text}</p>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="guest-home__button guest-home__button--main"
        onClick={() => setOpen(true)}
      >
        Створити акаунт
      </button>
      {/* Mounted per opening, so that it starts on the chosen form. */}
      {isOpen ? (
        <AuthModal isOpen initialMode="register" onClose={() => setOpen(false)} />
      ) : null}
    </section>
  );
}

/** The home page of a person without an account: use first, the account after. */
export function GuestHome({ popularMovies }: { popularMovies: Suggestion[] }) {
  return (
    <>
      <div className="guest-home">
        <section className="guest-home__first" aria-labelledby="guest-heading">
          <h1 id="guest-heading">
            <span>Знай, коли вийде.</span> <span>Знайди, що подивитись.</span>
          </h1>
          <NearestPremieres />
        </section>
        <TastePicker />
        <Tonight />
        <FrameTeaser />
        <AccountValue />
      </div>
      <TopTen items={popularMovies} />
    </>
  );
}
