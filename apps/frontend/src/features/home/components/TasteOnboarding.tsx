"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTasteTournament } from "../../profile/hooks/useTasteTournament";
import { useTasteOnboardingStatus } from "../hooks/useTasteOnboardingStatus";
import type { TasteKind } from "../../profile/types";
import { track } from "../../../shared/lib/analytics";
import { useAuth } from "../../../shared/state/auth";
import {
  clearTasteTransfer,
  syncTastePicks,
  useTastePicks,
} from "../store/tastePicks";

const labels: Record<TasteKind, Record<string, string>> = {
  genre: {
    action: "Бойовик",
    comedy: "Комедія",
    drama: "Драма",
    science_fiction: "Фантастика",
    thriller: "Трилер",
    adventure: "Пригоди",
    horror: "Жахи",
    romance: "Романтика",
    animation: "Анімація",
    fantasy: "Фентезі",
    mystery: "Детектив",
    documentary: "Документальні",
  },
  country: {
    US: "США",
    GB: "Британія",
    KR: "Корея",
    JP: "Японія",
    UA: "Україна",
    FR: "Франція",
    ES: "Іспанія",
    IN: "Індія",
  },
};

type Props = {
  forceOpen?: boolean;
  emphasis?: "inline" | "overlay";
};

type Celebration = "genre" | "country" | "completed" | null;

export function TasteOnboarding({ forceOpen = false, emphasis = "inline" }: Props) {
  const params = useSearchParams();
  const forcedByQuery = params.get("taste") === "1";
  const [postponed, setPostponed] = useState(false);
  const focusSurvey = useCallback((heading: HTMLHeadingElement | null) => {
    if (!forcedByQuery || !heading) return;
    heading.focus({ preventScroll: true });
  }, [forcedByQuery]);
  const forced = forceOpen || forcedByQuery;
  const genre = useTasteTournament("genre");
  const country = useTasteTournament("country");
  const {
    status,
    isLoading,
    error,
    saveError,
    isSaving,
    snooze,
    complete,
  } = useTasteOnboardingStatus();
  const { user } = useAuth();
  const transfer = useTastePicks((state) => state.transfer);
  // This account has just told its taste by picking titles: not asked again.
  const toldByPicks =
    !forced && transfer?.state === "sent" && transfer.userId === user?.id;
  const snoozedForPicksRef = useRef(false);
  const previousStageRef = useRef<string | null>(null);
  const trackedStartRef = useRef(false);
  const [celebration, setCelebration] = useState<Celebration>(null);

  const isSnoozed =
    !forced &&
    typeof status?.snoozedUntil === "string" &&
    new Date(status.snoozedUntil).getTime() > Date.now();

  useEffect(() => {
    syncTastePicks();
  }, []);

  useEffect(() => {
    if (!toldByPicks || !status || status.completed || isSnoozed) return;
    if (snoozedForPicksRef.current) return;
    snoozedForPicksRef.current = true;
    // Without the server's word the mark stays for the next time.
    snooze(90, clearTasteTransfer);
  });

  useEffect(() => {
    if (!status?.stage || toldByPicks) {
      return;
    }
    const previous = previousStageRef.current;
    if (!trackedStartRef.current && status.stage !== "completed") {
      track("taste_onboarding_started", { stage: status.stage });
      trackedStartRef.current = true;
    }
    if (previous === "genre" && status.stage === "country") {
      setCelebration("genre");
    } else if (previous && previous !== "completed" && status.stage === "completed") {
      setCelebration("completed");
      track("taste_onboarding_completed");
    }
    previousStageRef.current = status.stage;
  }, [status?.stage, toldByPicks]);

  const currentKind = status?.stage === "country" ? "country" : "genre";
  const current = currentKind === "genre" ? genre : country;
  const comparisonTarget = status?.targetComparisons ?? 8;
  const totalDone =
    Math.min(status?.genreComparisons ?? 0, comparisonTarget) +
    Math.min(status?.countryComparisons ?? 0, comparisonTarget);
  const totalTarget = (status?.targetComparisons ?? 8) * 2;
  const stageCopy = useMemo(() => {
    switch (status?.stage) {
      case "country":
        return {
          eyebrow: "Крок 2 з 2",
          title: "Тепер визначимо країни",
          body: "Жанри вже зловили. Ще кілька швидких виборів — і покажемо персональні рекомендації.",
        };
      case "completed":
        return {
          eyebrow: "Готово",
          title: "Смак відкалібровано",
          body: "Можеш повернутись до цього в профілі будь-коли, якщо захочеш освіжити рекомендації.",
        };
      default:
        return {
          eyebrow: "Крок 1 з 2",
          title: "Зробимо рекомендації твоїми",
          body: "Почнемо з жанрів, а потім уточнимо улюблені країни виробництва.",
        };
    }
  }, [status?.stage]);

  if (isLoading || toldByPicks || postponed) {
    return null;
  }

  // Optional discovery UI must never replace the home feed with an error panel.
  if (error || current.loadError) return null;

  if (!status?.stage || (status.completed && !celebration) || isSnoozed) return null;

  if (celebration) {
    const copy =
      celebration === "genre"
        ? {
            title: "Жанри збережено",
            body: "Дякую. Базу по жанрах уже зрозуміли. Тепер перейдемо до країн.",
            action: "Перейти до країн",
          }
        : celebration === "country"
          ? {
            title: "Країни теж готові",
            body: "Супер. Даних достатньо, щоб сформувати перші персональні рекомендації.",
            action: "Завершити",
            }
          : {
              title: "Калібрування завершено",
              body: "Тепер рекомендації мають відчутно краще тримати твій смак, але не замикати тебе в одній бульбашці.",
              action: "Закрити",
            };
    return (
      <section className={`taste-onboarding-shell${emphasis === "overlay" ? " taste-onboarding-shell--overlay" : ""}`}>
        <div className="taste-onboarding-shell__backdrop" aria-hidden="true" />
        <section className={`taste-onboarding taste-onboarding--celebration${emphasis === "overlay" ? " taste-onboarding--overlay" : ""}`}>
        <div className="taste-onboarding__burst" aria-hidden="true" />
        <p className="eyebrow">{celebration === "completed" ? "Готово" : "Дякую"}</p>
        <h2>{copy.title}</h2>
        <p>{copy.body}</p>
        <button
          type="button"
          className="taste-onboarding__primary"
          onClick={() => {
            if (celebration === "completed") {
              complete();
            }
            setCelebration(null);
          }}
        >
          {copy.action}
        </button>
        </section>
      </section>
    );
  }

  return (
    <section className={`taste-onboarding-shell${emphasis === "overlay" ? " taste-onboarding-shell--overlay" : ""}`}>
      <div className="taste-onboarding-shell__backdrop" aria-hidden="true" />
      <section className={`taste-onboarding${emphasis === "overlay" ? " taste-onboarding--overlay" : ""}`}>
      <div className="taste-onboarding__copy">
        <p className="eyebrow">{stageCopy.eyebrow}</p>
        <h2 ref={focusSurvey} tabIndex={-1}>{stageCopy.title}</h2>
        <p>{stageCopy.body}</p>
        <div className="taste-onboarding__progress" aria-label={`Прогрес ${totalDone} із ${totalTarget}`}>
          <span style={{ width: `${(totalDone / totalTarget) * 100}%` }} />
        </div>
        <div className="taste-onboarding__summary">
          <span>Жанри: {Math.min(status.genreComparisons, status.targetComparisons)}/{status.targetComparisons}</span>
          <span>Країни: {Math.min(status.countryComparisons, status.targetComparisons)}/{status.targetComparisons}</span>
        </div>
      </div>

      {(status.stage === "genre" || status.stage === "country") && current.pair?.left && current.pair.right ? (
        <div className="taste-onboarding__choice">
          <span>Що обираєш?</span>
          <button disabled={current.isSaving} onClick={() => current.compare("left")}>
            {labels[currentKind][current.pair.left] ?? current.pair.left}
          </button>
          <small>або</small>
          <button disabled={current.isSaving} onClick={() => current.compare("right")}>
            {labels[currentKind][current.pair.right] ?? current.pair.right}
          </button>
          <button
            className="taste-onboarding__tie"
            disabled={current.isSaving}
            onClick={() => current.compare("tie")}
          >
            Однаково
          </button>
        </div>
      ) : null}

      {(saveError || current.saveError) && (
        <p role="status">Не вдалося зберегти зміни. Спробуй ще раз.</p>
      )}
      <div className="taste-onboarding__footer">
        <button
          className="taste-onboarding__later"
          disabled={isSaving}
          onClick={() => snooze(1, () => setPostponed(true))}
          aria-label="Нагадати завтра"
        >
          Нагадати завтра
        </button>
        <span className="taste-onboarding__footnote">
          Завжди можна допройти це в профілі.
        </span>
      </div>
      </section>
    </section>
  );
}

/**
 * The survey on the home page. Opened on purpose (`/?taste=1`) it is the first
 * block: lower down, rails that load above it would push it off the screen.
 */
export function HomeTasteSurvey({ place }: { place: "top" | "feed" }) {
  const isOpenedOnPurpose = useSearchParams().get("taste") === "1";
  return isOpenedOnPurpose === (place === "top") ? (
    <TasteOnboarding emphasis="inline" />
  ) : null;
}
