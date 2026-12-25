"use client";

import type { ReactNode, Ref } from "react";
import { useRouter } from "next/navigation";
import { Confetti } from "./Confetti";
import { ShareResultButton } from "./ShareResultButton";
import { useCountUp } from "../hooks/useCountUp";
import { GameFinds } from "./GameFinds";
import type { GameTitleCard } from "../api/games";

export type SummaryStat = {
  label: string;
  /** Counts up when numeric; strings like "8 / 10" render as-is. */
  value: number | string;
  suffix?: string;
};

type Props = {
  title: string;
  stats: SummaryStat[];
  /** Per-question outcomes, drawn as the shareable square row. */
  squares?: boolean[];
  shareText?: string;
  /** Omitted when the round cannot be played again. */
  onReplay?: () => void;
  /** Where the leaving button goes; it becomes primary without `onReplay`. */
  exit?: { label: string; href: string };
  exitRef?: Ref<HTMLButtonElement>;
  replayLabel?: string;
  celebrate?: boolean;
  extra?: ReactNode;
  titles?: GameTitleCard[];
};

function StatValue({ stat }: { stat: SummaryStat }) {
  const numeric = typeof stat.value === "number" ? stat.value : 0;
  const counted = useCountUp(numeric);
  return (
    <strong>
      {typeof stat.value === "number" ? counted : stat.value}
      {stat.suffix ?? ""}
    </strong>
  );
}

/**
 * One summary for all eight games. Each screen used to carry its own copy,
 * which is why the same result looked slightly different every time.
 */
export function GameSummary({
  title,
  stats,
  squares,
  shareText,
  onReplay,
  replayLabel = "Зіграти ще",
  exit = { label: "До ігор", href: "/games" },
  exitRef,
  celebrate = false,
  extra,
  titles,
}: Props) {
  const router = useRouter();

  return (
    <div className="game-summary">
      {celebrate ? <Confetti /> : null}
      <h2>{title}</h2>

      <div className="game-summary__stats">
        {stats.map((stat) => (
          <div key={stat.label} className="game-summary__stat">
            <StatValue stat={stat} />
            <span>{stat.label}</span>
          </div>
        ))}
      </div>

      {squares && squares.length > 0 ? (
        <p className="game-summary__squares" aria-hidden="true">
          {squares.map((ok, index) => (
            <span key={index} className={ok ? "is-ok" : "is-miss"} />
          ))}
        </p>
      ) : null}

      {extra}

      <div className="game-summary__actions">
        {onReplay ? (
          <button type="button" className="primary" onClick={onReplay}>
            {replayLabel}
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            ref={exitRef}
            onClick={() => router.push(exit.href)}
          >
            {exit.label}
          </button>
        )}
        {shareText ? <ShareResultButton text={shareText} /> : null}
        {onReplay ? (
          <button type="button" onClick={() => router.push(exit.href)}>
            {exit.label}
          </button>
        ) : null}
      </div>
      {titles?.length ? <GameFinds titles={titles} /> : null}
    </div>
  );
}
