"use client";

import { useEffect, useRef } from "react";
import type { Details } from "../../../shared/lib/release";
import { copy } from "../../../shared/lib/strings";
import { canMarkEpisode, episodeNote, type SeriesTracking } from "../../../shared/lib/tracking";
import { useAuth } from "../../../shared/state/auth";
import { useSeriesTracking, useTrackingWrite } from "../hooks/useSeriesTracking";

const text = copy.tracking;

type Props = { details: Details; hasWatchlist: boolean };

/** Where the viewer is in a series, with start and stop. Reads the watchlist only to explain it. */
export function TrackingStatus({ details, hasWatchlist }: Props) {
  const { user, accessToken } = useAuth();
  if (!user || !accessToken || details.mediaType !== "tv") return null;
  return <Status key={`${user.id}:${details.id}`} userId={user.id} tmdbId={details.id} hasWatchlist={hasWatchlist} />;
}

function Status({ userId, tmdbId, hasWatchlist }: { userId: string; tmdbId: number; hasWatchlist: boolean }) {
  const query = useSeriesTracking(userId, tmdbId, true);
  const tracking = query.data;
  const writer = useTrackingWrite(userId, tmdbId);
  const line = useRef<HTMLDivElement>(null);
  const retried = useRef(false);

  // The retry button goes away once the state arrives. The state line has its own key,
  // so React never turns that button into start or stop under the finger.
  useEffect(() => {
    if (!tracking || !retried.current) return;
    retried.current = false;
    if (document.activeElement === document.body) line.current?.focus();
  }, [tracking]);

  if (tracking === null) return null;

  if (!tracking) {
    // Stays up while a retry runs, so the button does not vanish under the finger.
    const failed = query.isError || (query.errorUpdateCount > 0 && query.isFetching);
    return (
      <div className="tracking-status">
        {failed ? (
          <div className="tracking-status__line" key="failed">
            <p className="tracking-status__main" role="alert">{text.loadError}</p>
            <button
              type="button"
              className="tracking-status__button"
              aria-disabled={query.isFetching}
              onClick={() => {
                if (query.isFetching) return;
                retried.current = true;
                void query.refetch();
              }}
            >
              {text.retry}
            </button>
          </div>
        ) : (
          <div className="tracking-status__line">
            <p className="tracking-status__loading">{text.loading}</p>
          </div>
        )}
      </div>
    );
  }

  const { main, note, button, accent } = describe(tracking);
  const stopped = Boolean(writer.variables && "inProgress" in writer.variables && !writer.variables.inProgress);
  const saved = stopped ? `${text.saved}. ${text.marksKeptHint}` : text.saved;
  // Stopping always says that nothing is lost, also when no position is left to show.
  const shownNote = note || (writer.isSuccess && stopped && !tracking.inProgress ? text.marksKeptHint : "");

  return (
    <div className="tracking-status">
      <div className="tracking-status__line" key="state" ref={line} tabIndex={-1}>
        {main || shownNote ? (
          <p className="tracking-status__main">
            {tracking.inProgress ? <span className="tracking-status__dot" aria-hidden="true" /> : null}
            {!tracking.inProgress && tracking.completed ? <span className="tracking-status__check" aria-hidden="true">✓</span> : null}
            {main ? <span>{main}</span> : null}
            {shownNote ? <small>{shownNote}</small> : null}
          </p>
        ) : null}
        <button
          type="button"
          className={`tracking-status__button${accent ? " is-accent" : ""}`}
          aria-disabled={writer.busy}
          aria-label={tracking.inProgress && !writer.isPending ? text.stopLabel : undefined}
          onClick={() => writer.write({ inProgress: !tracking.inProgress })}
        >
          {writer.isPending ? text.saving : button}
        </button>
      </div>
      {writer.isError ? <p className="tracking-status__hint" role="alert">{text.saveError}</p> : null}
      {tracking.inProgress && hasWatchlist ? <p className="tracking-status__hint">{text.listHint}</p> : null}
      <p className="visually-hidden" role="status">{writer.isSuccess ? saved : ""}</p>
    </div>
  );
}

function describe(tracking: SeriesTracking) {
  const { seasonNumber, episodeNumber } = tracking;
  const position =
    seasonNumber !== undefined && episodeNumber !== undefined ? text.position(seasonNumber, episodeNumber) : "";

  if (tracking.inProgress) {
    const state = tracking.rewatch ? text.rewatch : text.watching;
    return {
      main: position ? `${state} · ${position}` : state,
      note: position && !canMarkEpisode(tracking) ? episodeNote(tracking) : "",
      button: text.stop,
      accent: false,
    };
  }
  // A completed answer may still carry a position, which is not a stopping point.
  if (tracking.completed) return { main: text.completed, note: "", button: text.watchAgain, accent: true };
  if (position) {
    return {
      main: text.stoppedAt(seasonNumber!, episodeNumber!),
      note: text.marksKeptHint,
      button: text.resume,
      accent: true,
    };
  }
  return { main: "", note: "", button: text.start, accent: true };
}
