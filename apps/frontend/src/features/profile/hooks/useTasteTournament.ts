"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";
import type { TasteKind } from "../store/tasteStore";

export type TasteItem = {
  id: string;
  score: number;
  comparisons: number;
  confidence: number;
};

export type TastePair = {
  kind: TasteKind;
  left: string;
  right: string;
  round: number;
};

type Winner = "left" | "right" | "tie";

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || "Не вдалося оновити смак");
  }
  return payload as T;
}

export function useTasteTournament(kind: TasteKind) {
  const { user, accessToken } = useAuth();
  const queryClient = useQueryClient();
  const enabled = Boolean(user && accessToken);
  const key = webQueryKeys.taste(user?.id ?? "guest", kind);

  const rankings = useQuery({
    queryKey: key,
    enabled,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`/api/taste?kind=${kind}`, {
        signal,
      }, user?.id);
      return parseResponse<{ items: TasteItem[] }>(response);
    },
  });

  const pair = useQuery({
    queryKey: [...key, "next"],
    enabled,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`/api/taste/next?kind=${kind}`, {
        signal,
      }, user?.id);
      return parseResponse<TastePair>(response);
    },
  });

  const comparison = useMutation({
    mutationFn: async (winner: Winner) => {
      if (!pair.data) {
        throw new Error("Пара для порівняння ще не готова");
      }
      const failure = "Не вдалося зберегти вибір. Спробуй ще раз.";
      const response = await fetchWithAuth(`/api/taste?kind=${kind}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          left: pair.data.left,
          right: pair.data.right,
          winner,
        }),
      }, user?.id).catch(() => {
        throw new Error(failure);
      });
      if (response.status === 502 || response.status === 504) {
        throw new Error(failure);
      }
      return parseResponse<TastePair>(response);
    },
    onSuccess: (nextPair) => {
      queryClient.setQueryData([...key, "next"], nextPair);
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
      void queryClient.invalidateQueries({
        queryKey: webQueryKeys.tasteOnboarding(user?.id ?? "guest"),
      });
      void queryClient.invalidateQueries({
        queryKey: webQueryKeys.recommendations(user?.id ?? "guest"),
      });
    },
  });

  const items = rankings.data?.items ?? [];
  const comparisons = items.reduce((total, item) => total + item.comparisons, 0) / 2;
  const confidence = items.length
    ? items.reduce((total, item) => total + item.confidence, 0) / items.length
    : 0;

  return {
    items,
    pair: pair.data,
    comparisons,
    confidence,
    isLoading: rankings.isLoading || pair.isLoading,
    isSaving: comparison.isPending,
    error: comparison.error?.message || rankings.error?.message || pair.error?.message,
    loadError: rankings.error?.message || pair.error?.message,
    saveError: comparison.error?.message,
    compare: comparison.mutate,
  };
}
