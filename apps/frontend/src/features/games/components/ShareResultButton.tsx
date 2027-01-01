"use client";

import { useState } from "react";

type Props = {
  /** The Wordle-style text to share/copy. */
  text: string;
};

/**
 * Shares a result via the native share sheet when available, otherwise copies
 * it to the clipboard.
 */
export function ShareResultButton({ text }: Props) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  const share = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text });
        return;
      } catch {
        // Cancelled or unsupported payload — fall through to clipboard.
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setFailed(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard: show the text so that it can be copied by hand.
      setFailed(true);
    }
  };

  return (
    <>
      <button type="button" className="games-share" onClick={() => void share()}>
        {copied ? "Скопійовано ✓" : "Поділитись результатом"}
      </button>
      <span className="visually-hidden" aria-live="polite">
        {copied ? "Результат скопійовано" : ""}
      </span>
      {failed ? (
        <span className="games-share__error" role="alert">
          {`Не вдалося скопіювати. Виділи текст і скопіюй сам:\n${text}`}
        </span>
      ) : null}
    </>
  );
}
