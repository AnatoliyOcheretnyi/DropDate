"use client";

import { useEffect, useState, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { duelScoreMutationKey, type useSubmitDuelScore } from "../hooks/useGameChallenges";

type Props = {
  submit: ReturnType<typeof useSubmitDuelScore>;
  challengeId: string;
  /** Takes focus once the retry button is gone. */
  focusAfterRetry: RefObject<HTMLButtonElement>;
};

export function DuelScoreStatus({ submit, challengeId, focusAfterRetry }: Props) {
  const queryClient = useQueryClient();
  const [retried, setRetried] = useState(false);
  const { isSuccess, isError, isPending, variables, mutate } = submit;
  // A retry clears isError while it runs; keep the same block on screen.
  const failed = isError || (retried && isPending);

  useEffect(() => {
    if (isSuccess && retried) focusAfterRetry.current?.focus();
  }, [isSuccess, retried, focusAfterRetry]);

  const retry = () => {
    // Read from the cache, which updates before React does: a double click sends once.
    if (!variables || queryClient.isMutating({ mutationKey: duelScoreMutationKey(challengeId) })) {
      return;
    }
    setRetried(true);
    mutate(variables);
  };

  return (
    <div role="status" className="duel-send">
      {failed ? (
        <>
          <p className="games-error">Не вдалося надіслати рахунок.</p>
          <p className="duel-send__hint">Якщо вийти зараз, дуель лишиться «Твій хід».</p>
          <button type="button" className="games-share" aria-disabled={isPending} onClick={retry}>
            {isPending ? "Надсилаємо…" : "Надіслати ще раз"}
          </button>
        </>
      ) : (
        <p>{isSuccess ? "Рахунок надіслано." : "Надсилаємо рахунок…"}</p>
      )}
    </div>
  );
}
