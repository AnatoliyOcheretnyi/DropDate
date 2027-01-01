"use client";

import { useEffect, useState } from "react";
import { nextGameAt } from "../frameRules";

const pad = (value: number) => String(value).padStart(2, "0");

/** Time left to the next game; not a live region, so it is never read out by itself. */
export function FrameCountdown({ day }: { day: string }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const at = nextGameAt(day);
  const left = Math.floor((at - now) / 1000);
  if (left <= 0) return <p className="framegame__countdown">Чекаємо на новий кадр…</p>;
  // Created on each render: the formatter keeps the time zone it was made with.
  const local = new Intl.DateTimeFormat("uk-UA", { hour: "2-digit", minute: "2-digit" }).format(at);
  return (
    <p className="framegame__countdown">
      Наступна гра через{" "}
      <strong>
        {pad(Math.floor(left / 3600))}:{pad(Math.floor(left / 60) % 60)}:{pad(left % 60)}
      </strong>
      , о {local} за твоїм часом.
    </p>
  );
}
