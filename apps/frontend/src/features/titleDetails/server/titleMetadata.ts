import type { Metadata } from "next";
import type { Details } from "../../../shared/lib/release";

const MAX_ID = 2_147_483_647;
const DESCRIPTION_LENGTH = 160;

export type TitleRoute = { mediaType: Details["mediaType"]; id: number };

export function parseTitleParams(params: { mediaType: string; id: string }): TitleRoute | null {
  const { mediaType } = params;
  if (mediaType !== "movie" && mediaType !== "tv") return null;
  if (!/^[1-9]\d{0,9}$/.test(params.id)) return null;
  const id = Number(params.id);
  return id <= MAX_ID ? { mediaType, id } : null;
}

const formatDate = (value?: string) => {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("uk-UA", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
};

const nextEpisodeDate = (details: Details) =>
  details.mediaType === "tv" ? formatDate(details.nextAirDate) : null;

export const titleYear = (details: Details) =>
  /^\d{4}/.exec(details.releaseDate || details.firstAirDate || "")?.[0] ?? null;

/** The one date worth naming, or null when the backend sent none. */
export function titleDate(details: Details): { label: string; date: string } | null {
  if (details.mediaType === "movie") {
    const date = formatDate(details.releaseDate);
    return date ? { label: "Дата виходу", date } : null;
  }
  const next = nextEpisodeDate(details);
  if (next) return { label: "Нова серія", date: next };
  const first = formatDate(details.firstAirDate);
  return first ? { label: "Перший показ", date: first } : null;
}

const clip = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= DESCRIPTION_LENGTH) return flat;
  const cut = flat.slice(0, DESCRIPTION_LENGTH - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[.,;:!?—–-]+$/, "")}…`;
};

/** `details` is null when the backend was not asked or could not answer. */
export function titleMetadata({ mediaType, id }: TitleRoute, details: Details | null): Metadata {
  const url = `/title/${mediaType}/${id}`;
  if (!details) return { alternates: { canonical: url } };

  const year = titleYear(details);
  const named = year ? `${details.title} (${year})` : details.title;
  const title =
    mediaType === "movie"
      ? `${named}: дата виходу фільму`
      : nextEpisodeDate(details)
        ? `${details.title}: коли вийде нова серія`
        : named;

  const date = titleDate(details);
  // The formatted date already ends with the dot of «р.».
  const description =
    clip([date ? `${date.label}: ${date.date}` : "", details.overview ?? ""].join(" ")) ||
    `${named} на DropDate.`;
  const image =
    details.posterUrl?.replace("/w342/", "/w780/") || details.backdropUrl || "/opengraph-image";

  // A page's openGraph and twitter replace the root objects, so every field is set.
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: mediaType === "movie" ? "video.movie" : "video.tv_show",
      locale: "uk_UA",
      siteName: "DropDate",
      url,
      title,
      description,
      images: [image],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
