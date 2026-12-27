import { fetchWithAuth } from "../../../shared/state/auth";

/** A score field that is absent or null means "not played"; 0 is a played round. */
export type GameChallenge = {
  id: string;
  creatorId: string;
  opponentId: string;
  gameId: string;
  seed: number;
  creatorScore?: number | null;
  opponentScore?: number | null;
};

export type ChallengeScore = {
  userId: string;
  challengeId: string;
  score: number;
};

export const DUEL_GAMES: { id: string; label: string }[] = [
  { id: "release_date", label: "Дати релізу" },
  { id: "rating", label: "Рейтинги" },
];

export const DUELS_HREF = "/games#duels";

export const duelRoundHref = (duel: GameChallenge) =>
  `/games/battle?mode=${duel.gameId}&challenge=${duel.id}&seed=${duel.seed}`;

export const myDuelScore = (duel: GameChallenge, userId: string) =>
  (duel.creatorId === userId ? duel.creatorScore : duel.opponentScore) ?? null;

export const theirDuelScore = (duel: GameChallenge, userId: string) =>
  (duel.creatorId === userId ? duel.opponentScore : duel.creatorScore) ?? null;

export async function fetchGameChallenges(
  userId: string,
  signal?: AbortSignal,
): Promise<GameChallenge[]> {
  const response = await fetchWithAuth("/api/games/challenges", { signal }, userId);
  if (!response.ok) {
    throw new Error("Не вдалося завантажити дуелі");
  }
  const payload = (await response.json()) as { items?: GameChallenge[] | null } | null;
  // Anything but a list or an explicit null must not read as "no duels yet".
  if (payload?.items !== null && !Array.isArray(payload?.items)) {
    throw new Error("Не вдалося завантажити дуелі");
  }
  return payload?.items ?? [];
}

export async function submitChallengeScore({ userId, challengeId, score }: ChallengeScore) {
  const response = await fetchWithAuth(
    "/api/games/challenges",
    {
      method: "POST",
      wake: "repeat",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId, score }),
    },
    userId,
  );
  if (!response.ok) {
    throw new Error("Не вдалося надіслати рахунок");
  }
}
