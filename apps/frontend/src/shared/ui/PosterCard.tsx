"use client";

import Link from "next/link";
import type { Suggestion } from "../lib/release";
import { copy } from "../lib/strings";
import type { ListType } from "../types/releases";
import { CoverImage } from "./CoverImage";
import { ListBadges } from "./ListBadges";
import { MovieInfoButton } from "./MovieInfoButton";

type Props = {
  item: Suggestion;
  listTypes: ListType[];
  imageSizes: string;
  onSelect?: (suggestion: Suggestion) => void;
  onChangeLists?: (suggestion: Suggestion, next: ListType[]) => void;
};

export function PosterCard({
  item,
  listTypes,
  imageSizes,
  onSelect,
  onChangeLists,
}: Props) {
  const saved = listTypes.length > 0;
  const activate = onSelect ? () => onSelect(item) : undefined;

  const poster = (
    <div className="poster-card__media">
      {item.posterUrl ? (
        <CoverImage
          src={item.posterUrl}
          alt={onSelect ? item.title : ""}
          sizes={imageSizes}
        />
      ) : (
        <div className="poster-card-fallback">{item.title.slice(0, 1)}</div>
      )}
    </div>
  );

  return (
    <div
      className={`poster-card${saved ? " saved" : ""}${activate ? "" : " poster-card--linked"}`}
      role={onSelect ? "button" : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={activate}
      onKeyDown={
        activate
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                activate();
              }
            }
          : undefined
      }
    >
      {onSelect ? poster : (
        <Link
          className="poster-card__link"
          href={`/title/${item.mediaType}/${item.id}`}
          aria-label={item.title}
        >
          {poster}
        </Link>
      )}
      <MovieInfoButton
        tmdbId={item.id}
        mediaType={item.mediaType}
        title={item.title}
        onActivate={activate}
        activeLists={listTypes}
        onChangeLists={
          onChangeLists ? (next) => onChangeLists(item, next) : undefined
        }
      />
      <ListBadges listTypes={listTypes} />
      <div className="poster-card__content">
        <span className="poster-card__title">{item.title}</span>
        <span className="poster-card__meta">
          {item.mediaType === "movie" ? copy.mediaType.movie : copy.mediaType.series}
          {item.year ? ` · ${item.year}` : ""}
        </span>
      </div>
    </div>
  );
}
