import {
  ATTEMPTS,
  emptyStats,
  type FrameCard,
  type FrameRound,
  type FrameState,
  type FrameStats,
} from "../frameRules";

export const FRAME_KEY = "dropdate.games.frame.v1";

const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;
const isId = (value: unknown) => isCount(value) && value > 0;
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

export function isFrameCard(value: unknown): value is FrameCard {
  const card = value as Partial<FrameCard> | null | undefined;
  return Boolean(
    card &&
      isId(card.tmdbId) &&
      card.mediaType === "movie" &&
      isText(card.title) &&
      isText(card.year) &&
      isText(card.releaseDate) &&
      isText(card.backdropUrl) &&
      card.backdropUrl.startsWith("https://image.tmdb.org/") &&
      Array.isArray(card.genres) &&
      isText(card.genres[0]),
  );
}

function isRound(value: unknown): value is FrameRound {
  const round = value as Partial<FrameRound> | null | undefined;
  return Boolean(
    round &&
      isDay(round.day) &&
      isFrameCard(round.card) &&
      Array.isArray(round.guesses) &&
      round.guesses.length <= ATTEMPTS &&
      round.guesses.every((guess) => guess && isId(guess.tmdbId) && isText(guess.title)) &&
      ["playing", "won", "lost"].includes(round.status as string),
  );
}

function isStats(value: unknown): value is FrameStats {
  const stats = value as Partial<FrameStats> | null | undefined;
  return Boolean(
    stats &&
      (stats.lastFinishedDay === null || isDay(stats.lastFinishedDay)) &&
      isCount(stats.currentStreak) &&
      isCount(stats.bestStreak) &&
      Array.isArray(stats.distribution) &&
      stats.distribution.length === ATTEMPTS + 1 &&
      stats.distribution.every(isCount),
  );
}

/** Missing, damaged, blocked or unknown-version data reads as an empty state. */
export function readFrameState(): FrameState {
  try {
    const data = JSON.parse(window.localStorage.getItem(FRAME_KEY) ?? "null");
    if (data?.version === 1) {
      return {
        round: isRound(data.round) ? data.round : null,
        stats: isStats(data.stats) ? data.stats : emptyStats(),
      };
    }
  } catch {
    // Fall through to the empty state.
  }
  return { round: null, stats: emptyStats() };
}

export function writeFrameState(state: FrameState) {
  try {
    window.localStorage.setItem(FRAME_KEY, JSON.stringify({ version: 1, ...state }));
  } catch {
    // Blocked or full storage must not stop the game.
  }
}

/**
 * What this tab knows, merged with what another tab may have written since. The
 * further of the two wins, so a day is never played or counted twice.
 */
export function mergeFrameState(mine: FrameState, stored: FrameState): FrameState {
  const own = mine.round;
  const other = stored.round;
  const takeOther =
    other &&
    (!own ||
      other.day > own.day ||
      (other.day === own.day && other.guesses.length >= own.guesses.length));
  return {
    round: takeOther ? other : own,
    stats:
      (stored.stats.lastFinishedDay ?? "") >= (mine.stats.lastFinishedDay ?? "")
        ? stored.stats
        : mine.stats,
  };
}
