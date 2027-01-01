"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useIsMutating } from "@tanstack/react-query";
import { useAuth } from "../../../shared/state/auth";
import { AuthModal } from "../../../widgets/AuthModal";
import { DUELS_HREF, myDuelScore, type GameChallenge } from "../api/challenges";
import { duelScoreMutationKey, useGameChallenges } from "../hooks/useGameChallenges";
import { GameShell } from "./GameShell";

export type PlayableDuel = GameChallenge & { userId: string };

type Decision =
  | { kind: "play"; userId: string; duel: PlayableDuel }
  | { kind: "played"; userId: string; score: number }
  | { kind: "missing"; userId: string };

type Props = {
  challengeId: string;
  children: (duel: PlayableDuel) => ReactNode;
};

/**
 * Decides whether a duel link may start a round. The server accepts a repeated
 * score, so the round starts only after a fresh list says it has not been
 * played. Mount with `key={challengeId}`.
 */
export function DuelGate({ challengeId, children }: Props) {
  const { user, isLoading } = useAuth();
  const sending = useIsMutating({ mutationKey: duelScoreMutationKey(challengeId) });
  const challenges = useGameChallenges();
  const [locked, setLocked] = useState<Decision | null>(null);

  // A decision survives token and cache updates, and a lost session: the round
  // on screen must stay to offer "send again". Another account decides anew.
  const kept = locked && (!user || user.id === locked.userId) ? locked : null;

  let fresh: Decision | null = null;
  if (
    !kept &&
    !isLoading &&
    user &&
    sending === 0 &&
    challenges.isFetchedAfterMount &&
    !challenges.isFetching &&
    !challenges.isError
  ) {
    const duel = challenges.data?.find((item) => item.id === challengeId);
    const score = duel ? myDuelScore(duel, user.id) : null;
    fresh = !duel
      ? { kind: "missing", userId: user.id }
      : score === null
        ? { kind: "play", userId: user.id, duel: { ...duel, userId: user.id } }
        : { kind: "played", userId: user.id, score };
  }

  // Stored during render: `kept` is set on the next pass, so this runs once.
  if (fresh) setLocked(fresh);

  const decision = kept ?? fresh;

  if (decision?.kind === "play") {
    return <>{children(decision.duel)}</>;
  }
  if (decision?.kind === "played") {
    return (
      <Blocked title="Цей раунд уже зіграно" text={`Твій рахунок: ${decision.score} із 10.`} />
    );
  }
  if (decision?.kind === "missing") {
    return <Blocked title="Дуель не знайдено" text="Серед твоїх 30 останніх дуелей її немає." />;
  }
  if (!isLoading && !user) {
    return <Guest />;
  }
  if (!isLoading && challenges.isError && !challenges.isFetching) {
    return (
      <Blocked
        title="Не вдалося перевірити дуель"
        text="Перевір з'єднання й спробуй ще раз."
        onRetry={() => void challenges.refetch()}
      />
    );
  }
  return (
    <GameShell>
      <section className="games-setup">
        <p className="eyebrow">Дуель із другом</p>
        <div className="games-loading" role="status">
          <span className="games-loading__reel" aria-hidden="true" />
          Перевіряємо дуель…
        </div>
      </section>
    </GameShell>
  );
}

function Heading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children}
    </h1>
  );
}

function Blocked({ title, text, onRetry }: { title: string; text: string; onRetry?: () => void }) {
  const router = useRouter();
  return (
    <GameShell>
      <section className="games-setup">
        <p className="eyebrow">Дуель із другом</p>
        <Heading>{title}</Heading>
        <p>{text}</p>
        <div className="game-summary__actions">
          {onRetry ? (
            <button type="button" className="primary" onClick={onRetry}>
              Спробувати ще раз
            </button>
          ) : null}
          <button
            type="button"
            className={onRetry ? "games-share" : "primary"}
            onClick={() => router.push(DUELS_HREF)}
          >
            До дуелей
          </button>
        </div>
      </section>
    </GameShell>
  );
}

function Guest() {
  const router = useRouter();
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  return (
    <GameShell>
      <section className="games-setup">
        <p className="eyebrow">Дуель із другом</p>
        <Heading>Увійди, щоб зіграти дуель</Heading>
        <div className="game-summary__actions">
          <button type="button" className="primary" onClick={() => setIsAuthOpen(true)}>
            Увійти
          </button>
          <button type="button" className="games-share" onClick={() => router.push("/games")}>
            До ігор
          </button>
        </div>
      </section>
      <AuthModal
        isOpen={isAuthOpen}
        reason="play"
        onClose={() => setIsAuthOpen(false)}
      />
    </GameShell>
  );
}
