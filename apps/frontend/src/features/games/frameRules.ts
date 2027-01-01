import type { GameTitleCard } from "./api/games";

/** Rules of «Кадр дня». Pure: no clock, storage or DOM. */

// Blur (share of the picture width) and zoom after 0 to 5 misses.
export const BLUR = [6, 4.5, 3.2, 2.2, 1.4, 0.7];
export const ZOOM = [2.4, 2, 1.7, 1.45, 1.25, 1.1];

export const ATTEMPTS = 6;
const DAY_MS = 86_400_000;

export type FrameGuess = { tmdbId: number; title: string; year?: string };
export type FrameCard = GameTitleCard & {
  year: string;
  backdropUrl: string;
  genres: string[];
  releaseDate: string;
};
export type FrameRound = {
  day: string;
  card: FrameCard;
  guesses: FrameGuess[];
  status: "playing" | "won" | "lost";
};
export type FrameStats = {
  lastFinishedDay: string | null;
  currentStreak: number;
  bestStreak: number;
  /** Wins in 1 to 6 attempts, then losses. */
  distribution: number[];
};
export type FrameState = { round: FrameRound | null; stats: FrameStats };

export const emptyStats = (): FrameStats => ({
  lastFinishedDay: null,
  currentStreak: 0,
  bestStreak: 0,
  distribution: [0, 0, 0, 0, 0, 0, 0],
});

export const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const dayStart = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const previousDay = (day: string) => utcDay(dayStart(day) - DAY_MS);
export const nextGameAt = (day: string) => dayStart(day) + DAY_MS;

export const newRound = (day: string, card: FrameCard): FrameRound => ({
  day,
  card,
  guesses: [],
  status: "playing",
});

export const misses = (round: FrameRound) =>
  round.guesses.filter((guess) => guess.tmdbId !== round.card.tmdbId).length;

export const wasGuessed = (round: FrameRound, tmdbId: number) =>
  round.guesses.some((guess) => guess.tmdbId === tmdbId);

/** Returns the same state when the guess does not count. */
export function applyGuess(state: FrameState, guess: FrameGuess): FrameState {
  const { round } = state;
  if (!round || round.status !== "playing" || wasGuessed(round, guess.tmdbId)) return state;
  const guesses = [...round.guesses, guess];
  const status =
    guess.tmdbId === round.card.tmdbId ? "won" : guesses.length >= ATTEMPTS ? "lost" : "playing";
  const next: FrameRound = { ...round, guesses, status };
  return { round: next, stats: status === "playing" ? state.stats : finish(state.stats, next) };
}

function finish(stats: FrameStats, round: FrameRound): FrameStats {
  // A day is counted once; an older day than the last counted one never is.
  if (stats.lastFinishedDay && round.day <= stats.lastFinishedDay) return stats;
  const currentStreak =
    stats.lastFinishedDay === previousDay(round.day) ? stats.currentStreak + 1 : 1;
  const column = round.status === "won" ? round.guesses.length - 1 : ATTEMPTS;
  return {
    lastFinishedDay: round.day,
    currentStreak,
    bestStreak: Math.max(stats.bestStreak, currentStreak),
    distribution: stats.distribution.map((value, index) => value + (index === column ? 1 : 0)),
  };
}

export const visibleStreak = (stats: FrameStats, today: string) =>
  stats.lastFinishedDay && stats.lastFinishedDay >= previousDay(today) ? stats.currentStreak : 0;

/** Year after the third miss, genre after the fourth, first letter after the fifth. */
export function hints(round: FrameRound): string[] {
  const count = misses(round);
  const letter = round.card.title.match(/[\p{L}\p{N}]/u)?.[0].toLocaleUpperCase("uk-UA") ?? "";
  return [
    `Рік: ${round.card.year}`,
    `Жанр: ${round.card.genres[0]}`,
    `Назва починається на «${letter}»`,
  ].slice(0, Math.max(0, count - 2));
}

export const score = (round: FrameRound) =>
  `${round.status === "won" ? round.guesses.length : "X"}/${ATTEMPTS}`;

export function shareText(round: FrameRound, origin: string) {
  const date = new Intl.DateTimeFormat("uk-UA", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(dayStart(round.day));
  const squares = round.guesses
    .map((guess) => (guess.tmdbId === round.card.tmdbId ? "🟩" : "🟥"))
    .join("");
  return `DropDate · Кадр дня · ${date} · ${score(round)}\n${squares}\n${origin}/games/frame`;
}
