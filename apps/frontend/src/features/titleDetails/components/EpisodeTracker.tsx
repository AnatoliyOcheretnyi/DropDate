"use client";

import Image from "next/image";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Details } from "../../../shared/lib/release";
import { copy } from "../../../shared/lib/strings";
import { canMarkEpisode, episodeNote, isSamePosition, type SeriesTracking } from "../../../shared/lib/tracking";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";
import { useSeriesTracking, useTrackingWrite } from "../hooks/useSeriesTracking";

type Progress = { seasonNumber: number; episodeNumber: number; watched: boolean; rating?: number };
type EpisodeMeta = { episodeNumber: number; name: string; airDate?: string; runtime?: number; stillUrl?: string };
type Season = NonNullable<Details["seasons"]>[number];

type Writer = ReturnType<typeof useTrackingWrite>;

const text = copy.tracking;

/** "▶ Зараз тут: серія 8" or "Зупинка: серія 8" under a season's name. */
function SeasonPosition({ tracking }: { tracking: SeriesTracking }) {
  const note = canMarkEpisode(tracking) ? "" : ` · ${episodeNote(tracking)}`;
  return (
    <span className="episode-tracker__position">
      {tracking.inProgress ? (
        <>
          <span aria-hidden="true">▶ </span>
          {text.hereEpisode(tracking.episodeNumber!)}
        </>
      ) : (
        text.stoppedEpisode(tracking.episodeNumber!)
      )}
      {note}
    </span>
  );
}

function Pin({ filled = false }: { filled?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.2">
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
      {/* Filled, the hole is cut out in the pill's own background. */}
      <circle cx="12" cy="9.5" r="2.4" fill={filled ? "#07111a" : "none"} />
    </svg>
  );
}

/** The current episode says so; any other can be made current. Marks are not touched. */
function CurrentRow({ season, episode, current, writer }: { season: number; episode: number; current: boolean; writer: Writer }) {
  const button = useRef<HTMLButtonElement | null>(null);
  const mark = useRef<HTMLParagraphElement>(null);
  const hadFocus = useRef(false);
  const [dismissed, setDismissed] = useState(false);
  // The button is detached before it leaves the page, while it still has focus.
  const setButton = useCallback((node: HTMLButtonElement | null) => {
    if (!node) hadFocus.current = button.current === document.activeElement;
    button.current = node;
  }, []);
  useLayoutEffect(() => {
    if (current && hadFocus.current) mark.current?.focus();
    hadFocus.current = false;
  }, [current]);

  const chosen =
    writer.variables !== undefined &&
    "episodeNumber" in writer.variables &&
    isSamePosition(writer.variables, { seasonNumber: season, episodeNumber: episode });
  const saving = chosen && writer.isPending;

  return (
    <>
      {current ? (
        <p ref={mark} tabIndex={-1} className="episode-tracker__current is-here">
          <Pin filled />
          {text.nowHere}
        </p>
      ) : (
        <button
          ref={setButton}
          type="button"
          className={["episode-tracker__current", saving ? "is-saving" : "", dismissed ? "is-dismissed" : ""].filter(Boolean).join(" ")}
          aria-label={saving ? undefined : text.makeCurrentLabel(season, episode)}
          aria-disabled={writer.busy}
          onClick={() => writer.write({ seasonNumber: season, episodeNumber: episode })}
          onKeyDown={(event) => { if (event.key === "Escape") setDismissed(true); }}
          onBlur={() => setDismissed(false)}
          onPointerLeave={() => setDismissed(false)}
        >
          <span className="episode-tracker__pin">
            <Pin />
            {saving ? text.saving : null}
          </span>
          {saving ? null : <span className="episode-tracker__tip" aria-hidden="true">{text.makeCurrent}</span>}
        </button>
      )}
      {!current && chosen && writer.isError ? <p className="episode-tracker__row-error" role="alert">{text.saveFailedShort}</p> : null}
    </>
  );
}

function SeasonBlock({ season, tmdbId, accessToken, progress, update, defaultOpen, tracking, writer, failed }: { season: Season; tmdbId: number; accessToken: string; progress: Map<string, Progress>; update: (body: Record<string, unknown>) => void; defaultOpen: boolean; tracking?: SeriesTracking | null; writer: Writer; failed: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const metadata = useQuery({ queryKey: ["episode-metadata", tmdbId, season.seasonNumber], enabled: open, queryFn: async () => { const response = await fetch(`/api/episodes/metadata?tmdbId=${tmdbId}&season=${season.seasonNumber}`, { headers: { authorization: `Bearer ${accessToken}` } }); if (!response.ok) return [] as EpisodeMeta[]; return ((await response.json()).items ?? []) as EpisodeMeta[]; }, staleTime: 3_600_000 });
  const meta = new Map((metadata.data ?? []).map((item) => [item.episodeNumber, item]));
  const watchedCount = Array.from({ length: season.episodeCount }, (_, i) => progress.get(`${season.seasonNumber}:${i + 1}`)?.watched).filter(Boolean).length;
  // A completed series has no place to point at unless it is being watched again.
  const position = tracking && (tracking.inProgress || !tracking.completed) && tracking.seasonNumber === season.seasonNumber && tracking.episodeNumber !== undefined ? tracking : null;
  const percent = season.episodeCount ? Math.round((watchedCount / season.episodeCount) * 100) : 0;
  return <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><div><strong>{season.name || `Сезон ${season.seasonNumber}`}</strong><small>{season.airDate ? new Date(season.airDate).getFullYear() : `${season.episodeCount} епізодів`}{position ? <> · <SeasonPosition tracking={position} /></> : null}</small></div><div className="episode-tracker__season-progress"><span><i style={{ width: `${percent}%` }} /></span><b>{watchedCount}/{season.episodeCount}</b></div></summary>
    <div className="episode-tracker__bulk"><button onClick={() => update({ seasonNumber: season.seasonNumber, episodeCount: season.episodeCount, watched: true })}>✓ Переглянуто все</button><button onClick={() => update({ seasonNumber: season.seasonNumber, episodeCount: season.episodeCount, watched: false })}>Скинути сезон</button></div>
    {failed ? <p className="episode-tracker__error" role="alert">{copy.tracking.saveError}</p> : null}
    {metadata.isLoading ? <div className="episode-tracker__loading">Завантажуємо кадри епізодів…</div> : null}
    <div className="episode-tracker__grid">{Array.from({ length: season.episodeCount }, (_, index) => index + 1).map((episode) => { const item = progress.get(`${season.seasonNumber}:${episode}`); const info = meta.get(episode); const current = Boolean(tracking?.inProgress) && isSamePosition(tracking!, { seasonNumber: season.seasonNumber, episodeNumber: episode }); return <article key={episode} className={[item?.watched ? "is-watched" : "", current ? "is-current" : ""].filter(Boolean).join(" ")} aria-current={current ? "true" : undefined}>
      <div className="episode-tracker__shot">
      <button className="episode-tracker__still" aria-label={`${item?.watched ? "Скасувати перегляд" : "Позначити переглянутим"}: серія ${episode}`} onClick={() => update({ seasonNumber: season.seasonNumber, episodeNumber: episode, watched: !item?.watched })}>{info?.stillUrl ? <Image src={info.stillUrl} alt="" fill sizes="(max-width: 600px) 78vw, 260px" /> : <span className="episode-tracker__still-number">E{String(episode).padStart(2, "0")}</span>}<span className="episode-tracker__check">✓</span></button>
      {tracking ? <CurrentRow season={season.seasonNumber} episode={episode} current={current} writer={writer} /> : null}
      </div>
      <div className="episode-tracker__meta"><div><strong>{info?.name || `Серія ${episode}`}</strong><small>{info?.airDate ? new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "short", year: "numeric" }).format(new Date(info.airDate)) : `S${String(season.seasonNumber).padStart(2, "0")}E${String(episode).padStart(2, "0")}`}{info?.runtime ? ` · ${info.runtime} хв` : ""}</small></div><label><span>Твоя оцінка</span><select aria-label={`Оцінка серії ${episode}`} value={item?.rating ?? ""} onChange={(event) => { const rating = Number(event.target.value); if (rating) update({ seasonNumber: season.seasonNumber, episodeNumber: episode, rating }); }}><option value="">—</option>{Array.from({ length: 10 }, (_, value) => value + 1).map((rating) => <option key={rating} value={rating}>{rating}</option>)}</select></label></div>
    </article>; })}</div>
  </details>;
}

export function EpisodeTracker({ details }: { details: Details }) {
  const { user, accessToken } = useAuth();
  const seasons = details.seasons ?? [];
  // Without seasons there is nothing to mark; the hero keeps start and stop.
  if (!user || !accessToken || details.mediaType !== "tv" || !seasons.length) return null;
  return <Tracker key={`${user.id}:${details.id}`} seasons={seasons} tmdbId={details.id} userId={user.id} accessToken={accessToken} />;
}

function Tracker({ seasons, tmdbId, userId, accessToken }: { seasons: Season[]; tmdbId: number; userId: string; accessToken: string }) {
  const client = useQueryClient(); const key = ["episodes", userId, tmdbId];
  const [failedSeason, setFailedSeason] = useState<number | null>(null);
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => { const response = await fetchWithAuth(`/api/episodes?tmdbId=${tmdbId}`, { signal }, userId); if (!response.ok) throw new Error("progress failed"); return ((await response.json()).items ?? []) as Progress[]; } });
  const tracking = useSeriesTracking(userId, tmdbId, true).data;
  const writer = useTrackingWrite(userId, tmdbId);
  const mutation = useMutation({
    networkMode: "always",
    mutationFn: async (body: Record<string, unknown>) => { const response = await fetchWithAuth("/api/episodes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tmdbId, ...body }) }, userId); if (!response.ok) throw new Error("update failed"); },
    onMutate: () => setFailedSeason(null),
    onError: (_, body) => setFailedSeason(body.seasonNumber as number),
    onSuccess: () => Promise.all([client.invalidateQueries({ queryKey: key }), client.invalidateQueries({ queryKey: ["continue-watching", userId] })]),
  });
  const progress = new Map((query.data ?? []).map((item) => [`${item.seasonNumber}:${item.episodeNumber}`, item]));
  // The saved position can be in a season TMDB does not list yet; it is still shown.
  const unlisted = tracking && (tracking.inProgress || !tracking.completed) && tracking.seasonNumber !== undefined && tracking.episodeNumber !== undefined && !seasons.some((season) => season.seasonNumber === tracking.seasonNumber) ? tracking : null;
  return (
    <section className="details-section episode-tracker">
      <header><div><p className="eyebrow">Твій прогрес</p><h2>Епізоди</h2><p>Відмічай переглянуте та зберігай власні оцінки.</p></div></header>
      <div className="episode-tracker__seasons">
        {seasons.map((season) => <SeasonBlock key={season.seasonNumber} season={season} tmdbId={tmdbId} accessToken={accessToken} progress={progress} update={(body) => mutation.mutate(body)} defaultOpen={false} tracking={tracking} writer={writer} failed={failedSeason === season.seasonNumber} />)}
        {unlisted ? (
          <div className="episode-tracker__unlisted">
            <div><strong>{`${text.season} ${unlisted.seasonNumber}`}</strong><small><SeasonPosition tracking={unlisted} /></small></div>
            <div className="episode-tracker__season-progress"><b>—</b></div>
          </div>
        ) : null}
      </div>
      <p className="visually-hidden" role="status">{writer.isSuccess ? `${text.saved}. ${text.marksUnchangedHint}` : ""}</p>
    </section>
  );
}
