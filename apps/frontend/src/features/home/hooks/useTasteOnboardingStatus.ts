"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";

type TasteOnboardingTitle = {
  tmdbId: number;
  mediaType: "movie" | "tv";
  title: string;
  posterUrl?: string;
  year?: string;
  sentiment?: "liked" | "disliked" | "watchlist";
};

type TasteOnboardingStage = "genre" | "country" | "titles" | "completed";

type TasteOnboardingStatus = {
  stage: TasteOnboardingStage;
  completed: boolean;
  genreComparisons: number;
  countryComparisons: number;
  titleFeedbackCount: number;
  targetComparisons: number;
  targetTitleFeedback: number;
  snoozedUntil?: string;
  genresCompletedAt?: string;
  countriesCompletedAt?: string;
  titlesCompletedAt?: string;
  titles?: TasteOnboardingTitle[];
};

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error((payload as { message?: string }).message || "Taste onboarding failed");
  }
  return payload as T;
}

export function useTasteOnboardingStatus() {
  const { user, accessToken } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = webQueryKeys.tasteOnboarding(user?.id ?? "guest");
  const enabled = Boolean(user && accessToken);

  const status = useQuery({
    queryKey,
    enabled,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth("/api/taste/onboarding", {
        signal,
      }, user?.id);
      return parseResponse<TasteOnboardingStatus>(response);
    },
  });

  const mutate = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const response = await fetchWithAuth("/api/taste/onboarding", {
        method: "POST",
        wake: "repeat",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      }, user?.id);
      return parseResponse<TasteOnboardingStatus>(response);
    },
    onSuccess: (next, payload) => {
      queryClient.setQueryData(queryKey, next);
      // Feedback saves a status, which can take a finished series off home.
      if (payload.action === "feedback") {
        void queryClient.invalidateQueries({ queryKey: ["continue-watching", user?.id] });
      }
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({
        queryKey: webQueryKeys.recommendations(user?.id ?? "guest"),
      });
      void queryClient.invalidateQueries({
        queryKey: webQueryKeys.saved(user?.id ?? "guest"),
      });
    },
  });

  return {
    status: status.data,
    isLoading: status.isLoading,
    error: status.error?.message,
    saveError: mutate.error?.message,
    refetch: status.refetch,
    snooze: (days = 1, onSaved?: () => void) =>
      mutate.mutate({ action: "snooze", days }, { onSuccess: onSaved }),
    sendFeedback: (payload: Omit<TasteOnboardingTitle, "sentiment"> & { sentiment: "liked" | "disliked" | "watchlist" }) =>
      mutate.mutate({ action: "feedback", ...payload }),
    complete: () => mutate.mutate({ action: "complete" }),
    isSaving: mutate.isPending,
  };
}
