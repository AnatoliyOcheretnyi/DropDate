"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { Details } from "../../../shared/lib/release";
import { copy } from "../../../shared/lib/strings";
import { episodeNote, isSamePosition, type SeriesTracking } from "../../../shared/lib/tracking";
import { fetchWithAuth } from "../../../shared/state/auth";

const text = copy.tracking;

type Season = NonNullable<Details["seasons"]>[number];
type Write = { inProgress: boolean } | { seasonNumber: number; episodeNumber: number };

// Under the progress key, so one invalidation covers both.
const trackingKey = (userId: string | undefined, tmdbId: number) => ["episodes", userId, tmdbId, "tracking"];

/** `null` means the backend has no tracking endpoint, so there is no panel. */
export function useSeriesTracking(userId: string | undefined, tmdbId: number, enabled: boolean) {
  return useQuery({
    queryKey: trackingKey(userId, tmdbId),
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(`/api/episodes/tracking?tmdbId=${tmdbId}`, { signal }, userId);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(text.loadError);
      return (await response.json()).tracking as SeriesTracking;
    },
  });
}

export function TrackingPanel({ query, seasons, tmdbId, userId }: { query: UseQueryResult<SeriesTracking | null>; seasons: Season[]; tmdbId: number; userId: string }) {
  const tracking = query.data;
  if (tracking === null) return null;
  if (tracking) return <Panel tracking={tracking} seasons={seasons} tmdbId={tmdbId} userId={userId} />;
  if (query.isError) {
    return (
      <div className="tracking-panel">
        <p role="alert">{text.loadError}</p>
        <button type="button" className="tracking-panel__button" onClick={() => void query.refetch()}>{text.retry}</button>
      </div>
    );
  }
  return <div className="tracking-panel"><p className="tracking-panel__note">{text.loading}</p></div>;
}

function Panel({ tracking, seasons, tmdbId, userId }: { tracking: SeriesTracking; seasons: Season[]; tmdbId: number; userId: string }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<{ season: number; episode: number } | null>(null);
  const mutation = useMutation({
    // Offline must fail visibly, not queue the write for later.
    networkMode: "always",
    mutationFn: async (write: Write) => {
      const response = await fetchWithAuth(
        "/api/episodes/tracking",
        { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tmdbId, ...write }) },
        userId,
      );
      if (!response.ok) throw new Error(text.saveError);
      return (await response.json()).tracking as SeriesTracking;
    },
    onSuccess: async (saved) => {
      client.setQueryData(trackingKey(userId, tmdbId), saved);
      setDraft(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["episodes", userId, tmdbId] }),
        client.invalidateQueries({ queryKey: ["continue-watching", userId] }),
      ]);
    },
  });
  const busy = mutation.isPending;
  const write = (body: Write) => {
    if (!busy) mutation.mutate(body);
  };

  const { seasonNumber, episodeNumber } = tracking;
  const hasPosition = seasonNumber !== undefined && episodeNumber !== undefined;
  const firstSeason = seasons.find((season) => season.seasonNumber > 0 && season.episodeCount > 0)?.seasonNumber ?? 1;
  const selected = draft ?? { season: seasonNumber ?? firstSeason, episode: episodeNumber ?? 1 };

  // The current position can lie outside the listed seasons (an episode not
  // announced yet), so it is offered too: the pickers must show what is saved.
  const options = seasons.filter((season) => season.episodeCount > 0 || season.seasonNumber === seasonNumber);
  if (hasPosition && !options.some((season) => season.seasonNumber === seasonNumber)) {
    options.push({ seasonNumber, name: "", episodeCount: episodeNumber });
  }
  const episodeCount = Math.max(
    options.find((season) => season.seasonNumber === selected.season)?.episodeCount ?? 1,
    selected.season === seasonNumber ? (episodeNumber ?? 1) : 1,
  );
  const unchanged =
    tracking.inProgress &&
    isSamePosition({ seasonNumber: selected.season, episodeNumber: selected.episode }, tracking);

  const note = episodeNote(tracking);

  return (
    <div className="tracking-panel">
      {tracking.inProgress ? (
        <>
          {hasPosition ? (
            <div>
              <p className="tracking-panel__label">{text.currentEpisode}</p>
              <p className="tracking-panel__position">{text.position(seasonNumber, episodeNumber)}</p>
              {/* The rewatch note is already the second chip below. */}
              {note !== text.rewatch ? <p className="tracking-panel__note">{note}</p> : null}
            </div>
          ) : null}
          <div>
            <p className="tracking-panel__chips">
              <span className="tracking-panel__chip">{text.watching}</span>
              {tracking.rewatch ? <span className="tracking-panel__chip">{text.rewatch}</span> : null}
            </p>
            <p className="tracking-panel__note">{text.onHomeHint}</p>
          </div>
        </>
      ) : (
        <div>
          <p className="tracking-panel__position">{tracking.completed ? text.completed : text.notWatching}</p>
          {!tracking.completed && hasPosition ? (
            <p className="tracking-panel__note">{text.stoppedAt(seasonNumber, episodeNumber)}</p>
          ) : null}
        </div>
      )}

      {seasons.length > 0 ? (
        <>
          <div className="tracking-panel__pickers">
            <label>
              <span>{text.season}</span>
              <select value={selected.season} disabled={busy} onChange={(event) => setDraft({ season: Number(event.target.value), episode: 1 })}>
                {options.map((season) => (
                  <option key={season.seasonNumber} value={season.seasonNumber}>{season.name || `${text.season} ${season.seasonNumber}`}</option>
                ))}
              </select>
            </label>
            <label>
              <span>{text.episode}</span>
              <select value={selected.episode} disabled={busy} onChange={(event) => setDraft({ season: selected.season, episode: Number(event.target.value) })}>
                {Array.from({ length: episodeCount }, (_, index) => index + 1).map((episode) => (
                  <option key={episode} value={episode}>{episode}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="tracking-panel__button"
              aria-disabled={busy || unchanged}
              onClick={() => {
                if (!unchanged) write({ seasonNumber: selected.season, episodeNumber: selected.episode });
              }}
            >
              {text.save}
            </button>
          </div>
          <p className="tracking-panel__note">{text.marksUnchangedHint}</p>
        </>
      ) : null}

      <div>
        <button type="button" className="tracking-panel__button" aria-disabled={busy} onClick={() => write({ inProgress: !tracking.inProgress })}>
          {tracking.inProgress ? text.remove : text.add}
        </button>
        {tracking.inProgress ? <p className="tracking-panel__note">{text.marksKeptHint}</p> : null}
      </div>

      {busy ? <p className="tracking-panel__note">{text.saving}</p> : null}
      {mutation.isError ? <p role="alert">{text.saveError}</p> : null}
      <p className="visually-hidden" aria-live="polite">{mutation.isSuccess ? text.saved : ""}</p>
    </div>
  );
}
