import { requestApi } from "../../../shared/api/http";
import type { FrameCard } from "../frameRules";
import { isFrameCard } from "../store/frameStore";

export type GameMode = "release_date" | "rating" | "poster" | "timeline" | "year" | "movie_director" | "director_movie" | "movie_actor" | "actor_movie" | "frame";

export type GamePersonCard = { tmdbId: number; name: string; profileUrl?: string; role?: string };

export type GameTitleCard = {
  tmdbId: number;
  mediaType: "movie" | "tv";
  title: string;
  year?: string;
  posterUrl?: string;
  backdropUrl?: string;
  releaseDate?: string;
  rating?: number;
  /** Only mode frame sends it. */
  genres?: string[];
};

/**
 * One round. Pair modes fill left/right/answer; poster fills card/options/
 * answerId; timeline fills items (shuffled, dates included for the reveal);
 * year fills card.
 */
export type GameQuestion = {
  id: string;
  mode: GameMode;
  prompt: string;
  left?: GameTitleCard;
  right?: GameTitleCard;
  answer?: "left" | "right";
  card?: GameTitleCard;
  options?: GameTitleCard[];
  answerId?: number;
  items?: GameTitleCard[];
  person?: GamePersonCard;
  people?: GamePersonCard[];
};

export type GameQuestionsResponse = {
  items: GameQuestion[];
  meta: {
    mode: GameMode;
    count: number;
    generatedAt: string;
    /** Only mode frame sends it: the UTC day of the film. */
    day?: string;
  };
};

type FetchOptions = {
  signal?: AbortSignal;
  /** Request the deterministic daily set (same for every player). */
  daily?: boolean;
  seed?: string;
};

/**
 * fetchGameQuestions loads a set of questions for a mode through the Next.js
 * proxy. Throws on transport/backend failure so callers can show an error
 * state.
 */
export async function fetchGameQuestions(
  mode: GameMode,
  count: number,
  options: FetchOptions = {}
): Promise<GameQuestion[]> {
  const response = await requestApi<GameQuestionsResponse>({
    url: "/api/games/questions",
    method: "GET",
    params: { mode, count, ...(options.daily ? { daily: 1 } : {}), ...(options.seed ? { seed: options.seed } : {}) },
    signal: options.signal,
  });

  if (!response.ok || !response.payload) {
    throw new Error("Не вдалося завантажити гру");
  }

  return Array.isArray(response.payload.items) ? response.payload.items : [];
}

/**
 * The film of the current UTC day. Returns null when the server has none; throws
 * on a failed request or a response without the fields the game needs, which is
 * what an older backend looks like.
 */
export async function fetchFrameOfTheDay(): Promise<{ day: string; card: FrameCard } | null> {
  const response = await requestApi<GameQuestionsResponse>({
    url: "/api/games/questions",
    method: "GET",
    params: { mode: "frame", count: 1, daily: 1 },
  });
  const { items, meta } = response.payload ?? {};
  if (!response.ok || !Array.isArray(items)) {
    throw new Error("Не вдалося завантажити гру");
  }
  if (items.length === 0) return null;
  const { card, answerId } = items[0];
  if (!isFrameCard(card) || answerId !== card.tmdbId || !/^\d{4}-\d{2}-\d{2}$/.test(meta?.day ?? "")) {
    throw new Error("Не вдалося завантажити гру");
  }
  return { day: meta!.day!, card };
}
