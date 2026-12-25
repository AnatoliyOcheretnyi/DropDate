"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { useAuth } from "../../../shared/state/auth";
import {
  fetchGameChallenges,
  submitChallengeScore,
  type ChallengeScore,
  type GameChallenge,
} from "../api/challenges";

export function useGameChallenges() {
  const { user, accessToken } = useAuth();

  return useQuery({
    queryKey: webQueryKeys.gameChallenges(user?.id ?? "guest"),
    enabled: Boolean(user && accessToken),
    queryFn: ({ signal }) => fetchGameChallenges(user!.id, signal),
    // The other player changes this list, so a cached copy is never enough.
    refetchOnMount: "always",
    // The same after a sign-in on the open page: there nothing mounts anew.
    staleTime: 0,
    // Offline must end in the error state, not in an endless "loading".
    networkMode: "always",
  });
}

export const duelScoreMutationKey = (challengeId: string) =>
  ["game-challenge-score", challengeId] as const;

export function useSubmitDuelScore(challengeId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: duelScoreMutationKey(challengeId),
    mutationFn: (variables: ChallengeScore) => submitChallengeScore(variables),
    networkMode: "always",
    retry: 0,
    // On the mutation itself, so it also runs after the player has left.
    onSuccess: (_data, { userId, score }) => {
      const queryKey = webQueryKeys.gameChallenges(userId);
      queryClient.setQueryData<GameChallenge[]>(queryKey, (duels) =>
        duels?.map((duel) => {
          if (duel.id !== challengeId) return duel;
          return duel.creatorId === userId
            ? { ...duel, creatorScore: score }
            : { ...duel, opponentScore: score };
        }),
      );
      void queryClient.invalidateQueries({ queryKey });
    },
  });
}
