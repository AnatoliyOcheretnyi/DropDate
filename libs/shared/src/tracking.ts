import { copy } from "./strings";

export type Availability = "aired" | "upcoming" | "unknown";

/** One card of GET /episodes/continue. The optional fields are absent on an older backend. */
export type ContinueItem = {
  tmdbId: number;
  title: string;
  posterUrl: string;
  seasonNumber: number;
  episodeNumber: number;
  updatedAt?: string;
  watchedCount: number;
  episodeCount: number;
  availability?: Availability;
  airDate?: string;
  rewatch?: boolean;
  /** Every aired episode is watched; sent only on request and only by a newer backend. */
  finished?: boolean;
};

/** `tracking` of GET and POST /episodes/tracking. */
export type SeriesTracking = {
  inProgress: boolean;
  completed: boolean;
  rewatch: boolean;
  seasonNumber?: number;
  episodeNumber?: number;
  availability?: Availability;
  airDate?: string;
};

type EpisodeState = { availability?: Availability; airDate?: string; rewatch?: boolean };
type Position = { seasonNumber?: number; episodeNumber?: number };

const months = ["січ.", "лют.", "бер.", "квіт.", "трав.", "черв.", "лип.", "серп.", "вер.", "жовт.", "лист.", "груд."];

/**
 * "12 січ.", with the year when it is not the current one. The YYYY-MM-DD text is
 * read as written, so no timezone can move the day. Empty for anything else.
 */
export function formatAirDate(airDate: string | undefined, now: Date = new Date()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(airDate ?? "");
  if (!match) return "";
  const [, year, month, day] = match.map(Number);
  const name = months[month - 1];
  if (!name) return "";
  return year === now.getFullYear() ? `${day} ${name}` : `${day} ${name} ${year}`;
}

/** A missing availability means aired. */
export function canMarkEpisode(state: EpisodeState): boolean {
  return (state.availability ?? "aired") === "aired";
}

export function episodeNote(state: EpisodeState, now: Date = new Date()): string {
  if (state.availability === "upcoming") {
    const date = formatAirDate(state.airDate, now);
    return date ? copy.tracking.notReleasedOn(date) : copy.tracking.notReleased;
  }
  if (state.availability === "unknown") return copy.tracking.airDateUnknown;
  return state.rewatch ? copy.tracking.rewatch : copy.tracking.nextEpisode;
}

export function isSamePosition(a: Position, b: Position): boolean {
  return a.seasonNumber === b.seasonNumber && a.episodeNumber === b.episodeNumber;
}
