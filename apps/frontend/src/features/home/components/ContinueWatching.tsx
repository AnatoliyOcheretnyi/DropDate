"use client";
import { useHomeRail } from "./HomeRails";
import { MovieInfoButton } from "../../../shared/ui/MovieInfoButton";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { Icon } from "../../../shared/ui/Icon";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";
import { copy } from "../../../shared/lib/strings";
import { canMarkEpisode, episodeNote, type ContinueItem } from "../../../shared/lib/tracking";

const text = copy.tracking;

/** A window focus this soon after a request belongs to the same return. */
const FOCUS_REFETCH_GAP_MS = 1000;

/**
 * Every series the user has in progress, in the order of the API: watchable
 * ones first, then those waiting for a release, then finished ones that still
 * have no status.
 *
 * Each card leads with the still and a play affordance rather than a poster:
 * the question this row answers is "where was I", not "what is this", so the
 * current episode and the season progress carry the card.
 */
export function ContinueWatching() {
  const { user, accessToken } = useAuth();
  if (!user) return null;
  // Keyed by account, so no announcement or pending state survives a switch.
  return <ContinueRail key={user.id} userId={user.id} ready={Boolean(accessToken)} />;
}

function ContinueRail({ userId, ready }: { userId: string; ready: boolean }) {
  const [announcement, setAnnouncement] = useState("");
  const rowRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef<{ tmdbId: number; nextId?: number } | null>(null);
  const requestedAtRef = useRef(-Infinity);
  const client = useQueryClient();
  const queryKey = ["continue-watching", userId];

  const query = useQuery({
    queryKey,
    enabled: ready,
    queryFn: async ({ signal }) => {
      requestedAtRef.current = performance.now();
      const response = await fetchWithAuth("/api/episodes/continue?finished=1", { signal }, userId);
      if (!response.ok) throw new Error(text.loadListError);
      const payload = await response.json();
      return (Array.isArray(payload.items) ? payload.items : []) as ContinueItem[];
    },
    // A status set in another tab or on a phone removes a finished card.
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  const items = useHomeRail("continue", query.data ?? []);

  // Query refetches on `visibilitychange` only, which never fires when two
  // windows are visible side by side. A tab switch fires both events, so a
  // focus right after a request is skipped.
  const { refetch } = query;
  useEffect(() => {
    if (!ready) return;
    const onFocus = () => {
      if (performance.now() - requestedAtRef.current >= FOCUS_REFETCH_GAP_MS) void refetch();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [ready, refetch]);

  // A mark reorders or removes cards, which drops keyboard focus. Put it back,
  // unless the person has already moved somewhere else.
  useLayoutEffect(() => {
    const request = focusRef.current;
    if (!request) return;
    focusRef.current = null;
    const find = (id?: number) => rowRef.current?.querySelector<HTMLElement>(`[data-series="${id}"]`);
    const own = find(request.tmdbId);
    const active = document.activeElement;
    if (active && active !== document.body && !own?.contains(active)) return;
    const target = own ?? find(request.nextId);
    if (target) {
      (target.querySelector<HTMLElement>(".continue-watching__mark") ??
        target.querySelector<HTMLElement>(".continue-watching__card"))?.focus();
      return;
    }
    const main = document.querySelector("main");
    main?.setAttribute("tabindex", "-1");
    main?.focus({ preventScroll: true });
  }, [query.data]);

  function handleMarkStart(tmdbId: number) {
    const index = items.findIndex((item) => item.tmdbId === tmdbId);
    focusRef.current = { tmdbId, nextId: items[index + 1]?.tmdbId };
    setAnnouncement("");
  }

  function handleMarked(marked: ContinueItem) {
    const fresh = client.getQueryData<ContinueItem[]>(queryKey);
    const card = fresh?.find((item) => item.tmdbId === marked.tmdbId);
    const title = marked.title || text.untitled;
    // A backend without availability also drops series that wait for an episode,
    // so there a missing card does not mean the series is finished.
    const completed = card ? card.finished === true : Boolean(marked.availability);
    setAnnouncement(
      completed
        ? text.announceCompleted(title)
        : text.announceMarked(title, marked.seasonNumber, marked.episodeNumber),
    );
    // A series that now waits for a release moves back; focus has scrolled to it.
    if (rowRef.current && fresh?.[0]?.tmdbId === marked.tmdbId) rowRef.current.scrollLeft = 0;
  }

  const failed =
    !query.data && (query.isError || (query.errorUpdateCount > 0 && query.isFetching));

  return (
    <>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      {items.length > 0 || failed ? (
        <section
          className="continue-watching trend-bleed"
          aria-labelledby="continue-watching-title"
        >
          <div className="trend-inner">
            <header className="continue-watching__head">
              <div>
                <p className="new-releases__kicker">ПРОДОВЖИТИ ПЕРЕГЛЯД</p>
                <h2 id="continue-watching-title" className="new-releases__title">
                  Продовжити перегляд
                </h2>
              </div>
              <Link href="/saved" className="calendar-home__all">
                <span>Уся історія</span>
                <Icon name="history" size={16} />
              </Link>
            </header>

            {failed ? (
              <div className="continue-watching__failed">
                <p role="alert">{text.loadListError}</p>
                <button
                  type="button"
                  className="section-empty__action"
                  aria-disabled={query.isFetching}
                  onClick={() => {
                    if (!query.isFetching) void query.refetch();
                  }}
                >
                  {text.retry}
                </button>
              </div>
            ) : (
              <div className="continue-watching__row" ref={rowRef}>
                {items.map((item) => (
                  <ContinueCard
                    key={item.tmdbId}
                    item={item}
                    userId={userId}
                    onMarkStart={handleMarkStart}
                    onMarkFailed={() => {
                      focusRef.current = null;
                    }}
                    onMarked={handleMarked}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      ) : null}
    </>
  );
}

function ContinueCard({
  item,
  userId,
  onMarkStart,
  onMarkFailed,
  onMarked,
}: {
  item: ContinueItem;
  userId: string;
  onMarkStart: (tmdbId: number) => void;
  onMarkFailed: () => void;
  onMarked: (item: ContinueItem) => void;
}) {
  const client = useQueryClient();
  const mutation = useMutation({
    // Offline must fail visibly, not queue the mark for later.
    networkMode: "always",
    mutationFn: async (marked: ContinueItem) => {
      const response = await fetchWithAuth(
        "/api/episodes",
        {
          method: "POST",
          wake: "repeat",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tmdbId: marked.tmdbId,
            seasonNumber: marked.seasonNumber,
            episodeNumber: marked.episodeNumber,
            watched: true,
          }),
        },
        userId,
      );
      if (!response.ok) throw new Error(text.saveError);
    },
    onError: onMarkFailed,
    // Awaited, so the button stays busy until the card shows the new episode.
    onSuccess: async (_, marked) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["episodes", userId, marked.tmdbId] }),
        client.invalidateQueries({ queryKey: ["continue-watching", userId] }),
      ]);
      onMarked(marked);
    },
  });

  const title = item.title || text.untitled;
  const total = item.episodeCount;
  const watched = Math.min(item.watchedCount, total || item.watchedCount);
  const percent = total > 0 ? Math.round((watched / total) * 100) : 0;
  const metaId = `continue-watching-meta-${item.tmdbId}`;
  const waitId = `continue-watching-wait-${item.tmdbId}`;
  const nextId = `continue-watching-next-${item.tmdbId}`;
  const finished = item.finished === true;
  const markable = !finished && canMarkEpisode(item);
  const href = `/title/tv/${item.tmdbId}`;
  // A card that can be marked names its episode in the footer, not twice.
  const note = finished
    ? text.seriesEnded
    : mutation.isError
      ? text.saveFailedShort
      : markable
        ? ""
        : item.rewatch
          ? text.rewatch
          : text.nextEpisode;

  return (
    <div className="continue-watching__item" data-series={item.tmdbId}>
      <Link
        href={href}
        aria-label={title}
        aria-describedby={markable ? nextId : `${metaId} ${waitId}`}
        className="movie-card-surface continue-watching__card"
      >
        <span className="continue-watching__still">
          {item.posterUrl ? (
            <CoverImage src={item.posterUrl} alt="" sizes="248px" ariaHidden />
          ) : null}
          <span className="continue-watching__play" aria-hidden="true">
            <Icon name="play" size={16} />
          </span>
        </span>

        <span className="continue-watching__body">
          <strong className="continue-watching__title" title={title}>
            {title}
          </strong>
          <span className="continue-watching__meta" id={metaId}>
            {finished || markable ? null : (
              <span className="continue-watching__episode">
                S{item.seasonNumber} E{item.episodeNumber}
              </span>
            )}
            {note ? <span className="continue-watching__note">{note}</span> : null}
          </span>

          {/* Without the season length from TMDB a bar would be a guess, so
                the track only keeps its place and the count says less. */}
          <span className="continue-watching__progress">
            <span
              className={`continue-watching__track${total > 0 ? "" : " continue-watching__track--unknown"}`}
              aria-hidden="true"
            >
              <span className="continue-watching__bar" style={{ width: `${percent}%` }} />
            </span>
            <span className="continue-watching__count">
              Сезон {item.seasonNumber} ·{" "}
              {total > 0 ? `${watched} з ${total} серій` : `переглянуто: ${watched}`}
            </span>
          </span>
        </span>
      </Link>
      <MovieInfoButton
        tmdbId={item.tmdbId}
        mediaType="tv"
        title={title}
      />

      {/* The footer is always there, so every card has the same height. */}
      {markable ? (
        <div className="continue-watching__footer continue-watching__split">
          {/* The card link already serves the keyboard: no second tab stop. */}
          <Link className="continue-watching__next" id={nextId} href={href} tabIndex={-1}>
            <span>
              {mutation.isPending ? (
                text.saving
              ) : (
                <>
                  {item.rewatch ? text.rewatch : text.nextEpisode}:{" "}
                  <span className="continue-watching__code">
                    S{item.seasonNumber} E{item.episodeNumber}
                  </span>
                </>
              )}
            </span>
          </Link>
          {/* aria-disabled rather than disabled: a disabled button loses focus. */}
          <button
            type="button"
            className="continue-watching__mark"
            aria-disabled={mutation.isPending}
            aria-label={
              mutation.isPending
                ? text.saving
                : text.markLabel(title, item.seasonNumber, item.episodeNumber)
            }
            onClick={() => {
              if (mutation.isPending) return;
              onMarkStart(item.tmdbId);
              mutation.mutate(item);
            }}
          >
            <span aria-hidden="true">✓</span>
          </button>
        </div>
      ) : finished ? (
        <Link
          className="continue-watching__footer continue-watching__wait continue-watching__done"
          id={waitId}
          href={href}
          tabIndex={-1}
        >
          {text.finished}
        </Link>
      ) : (
        <p className="continue-watching__footer continue-watching__wait" id={waitId}>
          {episodeNote(item)}
        </p>
      )}
      {/* Announce updates separately from the series link. */}
      {mutation.isError ? (
        <p className="visually-hidden" role="alert">
          {text.saveError}
        </p>
      ) : null}
    </div>
  );
}
