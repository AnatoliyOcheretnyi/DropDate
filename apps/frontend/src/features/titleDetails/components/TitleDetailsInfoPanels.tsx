"use client";

import { copy } from "../../../shared/lib/strings";
import type { TitleMetaRow } from "../utils/titleMeta";
import { RatingScale } from "./RatingScale";
import { WatchStepper } from "./WatchStepper";

type Props = {
  metaRows: TitleMetaRow[];
  statusListType: string | null;
  /** A rating and a watch count belong to an account. */
  canRate: boolean;
  localRating?: number;
  localWatchCount: number;
  onRatingChange: (value: number) => void;
  onWatchCountChange: (delta: number) => void;
};

export function TitleDetailsInfoPanels({
  metaRows,
  statusListType,
  canRate,
  localRating,
  localWatchCount,
  onRatingChange,
  onWatchCountChange,
}: Props) {
  const hasInfo = metaRows.length > 0;
  const hasPersonal = Boolean(statusListType) && canRate;

  if (!hasInfo && !hasPersonal) {
    return null;
  }

  const single = hasInfo !== hasPersonal;

  return (
    <section className={`details-body details-section${single ? " details-body--single" : ""}`}>
      {hasInfo ? (
        <article className="details-info-card">
          <div className="details-section-head">
            <p className="eyebrow">Про фільм чи серіал</p>
            <h2>Основна інформація</h2>
          </div>
          <div className="details-grid">
            {metaRows.map((row, index) => (
              <div
                key={row.label}
                className="detail-row"
                style={{ ["--row-index" as string]: index }}
              >
                <span className="detail-label">{row.label}</span>
                <span className="detail-value">{row.value}</span>
              </div>
            ))}
          </div>
        </article>
      ) : null}

      {hasPersonal ? (
        <aside className="details-info-card details-personal-card">
          <div className="details-section-head">
            <p className="eyebrow">Моя бібліотека</p>
            <h2>{copy.details.labels.personalTitle}</h2>
          </div>

          <div className="details-user-controls">
            <div className="details-user-block">
              <span className="details-user-label">
                {copy.details.labels.yourRating}
              </span>
              <RatingScale value={localRating} onChange={onRatingChange} />
            </div>
            <div className="details-user-block details-user-block--row">
              <span className="details-user-label">
                {copy.details.labels.watchCount}
              </span>
              <WatchStepper
                value={localWatchCount}
                onChange={onWatchCountChange}
              />
            </div>
          </div>
        </aside>
      ) : null}
    </section>
  );
}
