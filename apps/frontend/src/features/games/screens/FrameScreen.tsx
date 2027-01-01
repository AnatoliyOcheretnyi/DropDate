"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { FrameAnswerField } from "../components/FrameAnswerField";
import { FrameCountdown } from "../components/FrameCountdown";
import { GameFinds } from "../components/GameFinds";
import { GameShell } from "../components/GameShell";
import { ShareResultButton } from "../components/ShareResultButton";
import {
  ATTEMPTS,
  hints,
  misses,
  score,
  shareText,
  visibleStreak,
  type FrameGuess,
  type FrameRound,
  type FrameStats,
} from "../frameRules";
import { useFrameGame } from "../hooks/useFrameGame";

// Blur (share of the picture width) and zoom after 0 to 5 misses.
const BLUR = [6, 4.5, 3.2, 2.2, 1.4, 0.7];
const ZOOM = [2.4, 2, 1.7, 1.45, 1.25, 1.1];

export function FrameScreen() {
  const { state, status, serverDay, unconfirmed, guess, retry } = useFrameGame();
  const round = status === "ready" ? (state?.round ?? null) : null;
  const playing = round?.status === "playing";
  const [announcement, setAnnouncement] = useState("");
  const resultRef = useRef<HTMLHeadingElement>(null);
  const focusResult = useRef(false);
  const shownDay = useRef<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const recheckRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // The answer field, which may have had focus, is replaced by the retry.
    if (unconfirmed && document.activeElement === document.body) recheckRef.current?.focus();
  }, [unconfirmed]);

  useEffect(() => {
    if (focusResult.current && resultRef.current) {
      focusResult.current = false;
      resultRef.current.focus();
    }
  }, [round]);

  useEffect(() => {
    if (!round) return;
    if (shownDay.current && shownDay.current !== round.day) {
      setAnnouncement("Почалася нова гра дня.");
      // The control that had focus may have left with the old day.
      if (document.activeElement === document.body) headingRef.current?.focus();
    }
    shownDay.current = round.day;
  }, [round]);

  const onPick = (choice: FrameGuess) => {
    const { state: after, counted, ended } = guess(choice);
    const next = after.round!;
    if (ended) {
      setAnnouncement("Доба минула. Перевіряємо новий кадр, спробу не витрачено.");
      return;
    }
    if (!counted) {
      setAnnouncement(
        next.status === "playing" ? `«${choice.title}» ти вже пробував. Спробу не витрачено.` : "",
      );
      return;
    }
    if (next.status !== "playing") {
      focusResult.current = true;
      setAnnouncement(
        `${next.status === "won" ? "Правильно!" : "Спроби закінчилися."} Це «${next.card.title}». Результат ${score(next)}.`,
      );
      return;
    }
    const opened = hints(next);
    setAnnouncement(
      [
        `Не «${choice.title}». Лишилось спроб: ${ATTEMPTS - next.guesses.length}. Кадр став чіткішим.`,
        opened.length ? `Нова підказка. ${opened[opened.length - 1]}.` : "",
      ].join(" "),
    );
  };

  return (
    <GameShell playing={playing}>
      <div className="framegame">
        <div className="games-head">
          <p className="eyebrow">Одна гра на добу</p>
          <h1 ref={headingRef} tabIndex={-1}>
            Кадр дня
          </h1>
          <p className="games-lead">
            Впізнай фільм за кадром. Маєш шість спроб, і після кожної помилки видно більше.
          </p>
        </div>

        <p className="visually-hidden" role="status" data-testid="frame-announcement">
          {announcement}
        </p>

        {status === "loading" && (
          <div className="games-loading" role="status">
            <span className="games-loading__reel" aria-hidden="true" />
            Перемотуємо плівку…
          </div>
        )}

        {(status === "error" || status === "unavailable") && (
          <div className="games-error" role="alert">
            <p>
              {status === "error"
                ? "Не вдалося отримати кадр дня."
                : "Сьогодні кадр недоступний."}{" "}
              Твоя серія не змінилась.
            </p>
            <button
              type="button"
              className="framegame__retry"
              onClick={() => {
                // The button is about to disappear.
                headingRef.current?.focus();
                retry();
              }}
            >
              Спробувати ще раз
            </button>
          </div>
        )}

        {round && state ? (
          <>
            {/* A new element per day: otherwise the sharp frame fades into the blur. */}
            <Picture key={round.day} round={round} />
            {playing ? (
              <>
                {unconfirmed ? null : (
                  <p className="framegame__attempt">
                    Спроба {round.guesses.length + 1} з {ATTEMPTS}
                  </p>
                )}
                {hints(round).length ? (
                  <ul className="framegame__hints" aria-label="Підказки">
                    {hints(round).map((hint) => (
                      <li key={hint}>{hint}</li>
                    ))}
                  </ul>
                ) : null}
                {unconfirmed ? (
                  <div className="games-error" role="alert">
                    <p>Доба минула, а новий кадр не вдалося отримати.</p>
                    <button
                      ref={recheckRef}
                      type="button"
                      className="framegame__retry"
                      onClick={() => {
                        headingRef.current?.focus();
                        retry();
                      }}
                    >
                      Спробувати ще раз
                    </button>
                  </div>
                ) : (
                  <FrameAnswerField
                    key={round.day}
                    tried={round.guesses.map((item) => item.tmdbId)}
                    onPick={onPick}
                  />
                )}
              </>
            ) : (
              <Result
                round={round}
                stats={state.stats}
                today={serverDay ?? round.day}
                headingRef={resultRef}
              />
            )}
            {playing ? <Guesses round={round} /> : null}
          </>
        ) : null}
      </div>
    </GameShell>
  );
}

function Guesses({ round }: { round: FrameRound }) {
  if (!round.guesses.length) return null;
  return (
    <ol className="framegame__guesses" aria-label="Твої спроби">
      {round.guesses.map((item) => {
        const hit = item.tmdbId === round.card.tmdbId;
        return (
          <li key={item.tmdbId} className={hit ? "is-hit" : undefined}>
            <span>
              {item.title}
              {item.year ? ` (${item.year})` : ""}
            </span>
            <strong>{hit ? "Так" : "Ні"}</strong>
          </li>
        );
      })}
    </ol>
  );
}

function Picture({ round }: { round: FrameRound }) {
  const step = Math.min(misses(round), BLUR.length - 1);
  const over = round.status !== "playing";
  return (
    <div
      className="framegame__frame"
      style={
        {
          "--frame-blur": over ? "0px" : `${BLUR[step]}cqw`,
          "--frame-zoom": over ? 1 : ZOOM[step],
        } as CSSProperties
      }
    >
      <CoverImage
        src={round.card.backdropUrl}
        alt="Кадр дня"
        sizes="(max-width: 760px) 100vw, 720px"
        priority
      />
    </div>
  );
}

function Result({
  round,
  stats,
  today,
  headingRef,
}: {
  round: FrameRound;
  stats: FrameStats;
  today: string;
  headingRef: React.RefObject<HTMLHeadingElement>;
}) {
  const max = Math.max(1, ...stats.distribution);
  return (
    <section className="framegame__result">
      <h2 ref={headingRef} tabIndex={-1}>
        {round.status === "won" ? "Вгадано" : "Не вгадано"} {score(round)}: «{round.card.title}»
      </h2>
      <p>{[round.card.year, round.card.genres.join(", ")].join(" · ")}</p>
      <FrameCountdown day={round.day} />
      <ShareResultButton text={shareText(round, window.location.origin)} />
      <Guesses round={round} />
      <dl className="framegame__streaks">
        <div>
          <dt>Серія днів</dt>
          <dd>{visibleStreak(stats, today)}</dd>
        </div>
        <div>
          <dt>Найкраща серія</dt>
          <dd>{stats.bestStreak}</dd>
        </div>
      </dl>
      <h3>Розподіл спроб</h3>
      <ul className="framegame__distribution">
        {stats.distribution.map((value, index) => (
          <li key={index}>
            <span>{index === ATTEMPTS ? "Не вгадано" : `Спроба ${index + 1}`}</span>
            <i aria-hidden="true">
              <b style={{ width: `${(value / max) * 100}%` }} />
            </i>
            <strong>{value}</strong>
          </li>
        ))}
      </ul>
      <GameFinds titles={[round.card]} heading="Збережи фільм дня" />
    </section>
  );
}
