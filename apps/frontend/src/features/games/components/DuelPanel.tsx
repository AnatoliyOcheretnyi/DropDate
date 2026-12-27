"use client";

import { useEffect, useRef, useState } from "react";
import { FriendAvatar } from "../../friends/components/FriendAvatar";
import { useAuth } from "../../../shared/state/auth";
import type { Friendship } from "../../../shared/types/friends";
import {
  DUEL_GAMES,
  duelRoundHref,
  myDuelScore,
  theirDuelScore,
  type GameChallenge,
} from "../api/challenges";
import { useGameChallenges } from "../hooks/useGameChallenges";

const COLLAPSED = 6;

type Props = {
  friends: Friendship[];
  friendsLoading: boolean;
  isCreating: boolean;
  /** Text for screen readers after a duel has been created. */
  announcement: string;
  createFailed?: boolean;
  onCreate: (opponentId: string, gameId: string) => void;
  onOpen: (href: string) => void;
};

/**
 * The challenge builder (who, then which game) and, under it, every duel of the
 * signed-in user with whose turn it is or who won.
 */
export function DuelPanel({
  friends,
  friendsLoading,
  isCreating,
  announcement,
  createFailed,
  onCreate,
  onOpen,
}: Props) {
  const [opponent, setOpponent] = useState("");
  const [gameId, setGameId] = useState(DUEL_GAMES[0].id);
  const sectionRef = useRef<HTMLElement | null>(null);
  const hasFriends = friends.length > 0;

  useEffect(() => {
    if (window.location.hash === "#duels") {
      sectionRef.current?.scrollIntoView?.({ block: "start", behavior: "instant" });
    }
  }, []);

  return (
    <section className="duel" id="duels" ref={sectionRef}>
      {hasFriends ? (
        <div className="duel__builder">
          <div className="duel__head">
            <p className="eyebrow">Дуель із другом</p>
            <h2>Однакові питання. Різні результати.</h2>
          </div>

          <p className="duel__step">1 · Обери суперника</p>
          <div className="duel__friends">
            {friends.map((entry) => {
              const label = entry.user.username || entry.user.email;
              const isActive = opponent === entry.user.id;
              return (
                <button
                  key={entry.user.id}
                  type="button"
                  className={`duel__friend${isActive ? " is-active" : ""}`}
                  aria-pressed={isActive}
                  onClick={() => setOpponent(entry.user.id)}
                >
                  <FriendAvatar label={label} />
                  <span>@{entry.user.username || "без юзернейму"}</span>
                </button>
              );
            })}
          </div>

          <p className="duel__step">2 · Обери гру</p>
          <div className="duel__games">
            {DUEL_GAMES.map((game) => (
              <button
                key={game.id}
                type="button"
                className={`duel__chip${gameId === game.id ? " is-active" : ""}`}
                aria-pressed={gameId === game.id}
                onClick={() => setGameId(game.id)}
              >
                {game.label}
              </button>
            ))}
          </div>

          <div className="duel__actions">
            <button
              type="button"
              className="primary"
              disabled={!opponent || isCreating}
              onClick={() => onCreate(opponent, gameId)}
            >
              {isCreating ? "Створюю…" : "Створити виклик →"}
            </button>
          </div>
          {createFailed && !isCreating ? (
            <p role="alert" className="games-error">
              Не вдалося створити виклик. Спробуй ще раз.
            </p>
          ) : null}
        </div>
      ) : null}
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      <DuelList friends={friends} friendsLoading={friendsLoading} onOpen={onOpen} />
    </section>
  );
}

function DuelList({
  friends,
  friendsLoading,
  onOpen,
}: Pick<Props, "friends" | "friendsLoading" | "onOpen">) {
  const { user } = useAuth();
  const { data, isError, isPending, refetch } = useGameChallenges();
  const [retrying, setRetrying] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const focusHeading = useRef(false);
  const userId = user?.id ?? "";

  // Also with a cached list: it may be out of date, and an empty one must not
  // read as "no duels". A refetch without data goes back to "pending", so the
  // retry is tracked here.
  const failed = isError || retrying;
  const duels = data ?? [];
  // A failed refresh with cached duels keeps them, so it waits for friends too.
  const loading = failed ? duels.length > 0 && friendsLoading : isPending || friendsLoading;

  useEffect(() => {
    if (focusHeading.current && !failed && !loading) {
      focusHeading.current = false;
      headingRef.current?.focus();
    }
  }, [failed, loading]);

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const result = await refetch();
    focusHeading.current = result.isSuccess;
    setRetrying(false);
  };

  const visible = expanded ? duels : duels.slice(0, COLLAPSED);
  const hidden = duels.slice(COLLAPSED);
  const hiddenTurns = hidden.filter((duel) => myDuelScore(duel, userId) === null).length;

  return (
    <div className="duel__incoming">
      {friends.length === 0 ? <p className="eyebrow">Дуель із другом</p> : null}
      <h3 id="duels-title" ref={headingRef} tabIndex={-1}>
        Твої дуелі
      </h3>
      {failed ? (
        <>
          <p className="games-error">Не вдалося завантажити дуелі.</p>
          <button
            type="button"
            className="duel__chip duel__retry"
            aria-disabled={retrying}
            onClick={() => void retry()}
          >
            {retrying ? "Пробуємо…" : "Спробувати ще раз"}
          </button>
        </>
      ) : null}
      {loading ? (
        <div className="games-loading">
          <span className="games-loading__reel" aria-hidden="true" />
          Завантажуємо дуелі…
        </div>
      ) : duels.length === 0 ? (
        failed ? null : <p className="duel__empty">Дуелей ще немає — створи першу.</p>
      ) : (
        <>
          <ul className="duel__list" aria-labelledby="duels-title">
            {visible.map((duel) => (
              <li key={duel.id}>
                <DuelRow duel={duel} userId={userId} friends={friends} onOpen={onOpen} />
              </li>
            ))}
          </ul>
          {hidden.length > 0 ? (
            <button
              type="button"
              className="duel__chip duel__more"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded
                ? "Згорнути"
                : `Показати ще ${hidden.length}${hiddenTurns ? ` · твій хід: ${hiddenTurns}` : ""}`}
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function DuelRow({
  duel,
  userId,
  friends,
  onOpen,
}: {
  duel: GameChallenge;
  userId: string;
  friends: Friendship[];
  onOpen: (href: string) => void;
}) {
  const rivalId = duel.creatorId === userId ? duel.opponentId : duel.creatorId;
  const username = friends.find((entry) => entry.user.id === rivalId)?.user.username;
  const name = username ? `@${username}` : "друг";
  const game = DUEL_GAMES.find((item) => item.id === duel.gameId)?.label ?? duel.gameId;
  const mine = myDuelScore(duel, userId);
  const theirs = theirDuelScore(duel, userId);

  const state =
    mine === null
      ? "Твій хід"
      : theirs === null
        ? "Чекаємо на друга"
        : mine > theirs
          ? "Ти переміг(-ла)"
          : mine < theirs
            ? `Переміг(-ла) ${name}`
            : "Нічия";

  const content = (
    <>
      <FriendAvatar label={username || "друг"} />
      <span className="duel__challenge-text">
        <strong>{name}</strong>
        <span>{game}</span>
        <span
          className={`duel__state${mine === null ? " is-turn" : theirs === null ? " is-waiting" : ""}`}
        >
          {state}
        </span>
      </span>
    </>
  );

  if (mine === null) {
    return (
      <button
        type="button"
        className="duel__challenge"
        onClick={() => onOpen(duelRoundHref(duel))}
      >
        {content}
        <span className="duel__challenge-cta">
          Зіграти <span aria-hidden="true">→</span>
        </span>
      </button>
    );
  }

  return (
    <div className="duel__challenge">
      {content}
      <span className="duel__score">
        <strong aria-hidden="true">{theirs === null ? `${mine}/10` : `${mine} : ${theirs}`}</strong>
        <span aria-hidden="true">{theirs === null ? "твій" : "ти : друг"}</span>
        <span className="visually-hidden">
          {theirs === null
            ? `Твій рахунок ${mine} із 10`
            : `Рахунок: твій ${mine}, суперника ${theirs}`}
        </span>
      </span>
    </div>
  );
}
