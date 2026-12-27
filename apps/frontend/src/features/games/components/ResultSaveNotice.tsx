"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../shared/state/auth";
import { useResultSaves } from "../store/resultSaves";

/** Says that a game result was not saved and offers to send it again. */
export function ResultSaveNotice() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const all = useResultSaves((state) => state.failed);
  const failed = all.filter((item) => item.userId === user?.id);
  const [sending, setSending] = useState(false);
  const [saved, setSaved] = useState(false);
  const savedRef = useRef<HTMLParagraphElement | null>(null);

  // The button is gone by now, so focus moves to what replaced it.
  useEffect(() => {
    if (saved) savedRef.current?.focus();
  }, [saved]);

  const retry = async () => {
    if (sending) return;
    setSending(true);
    setSaved(false);
    let ok = true;
    for (const item of failed) {
      ok = (await useResultSaves.getState().save(item)) && ok;
    }
    setSending(false);
    setSaved(ok);
    void queryClient.invalidateQueries({ queryKey: ["game-stats", user?.id] });
  };

  if (failed.length > 0) {
    return (
      <div>
        <p role="alert" className="games-error">
          Не вдалося зберегти результат гри. Спробуй ще раз.
        </p>
        <button
          type="button"
          className="duel__chip"
          aria-disabled={sending}
          onClick={() => void retry()}
        >
          {sending ? "Зберігаємо…" : "Зберегти ще раз"}
        </button>
      </div>
    );
  }
  return saved ? (
    <p ref={savedRef} tabIndex={-1} role="status">
      Результат збережено.
    </p>
  ) : null;
}
