"use client";

import Link from "next/link";
import { useState } from "react";
import { ListPickerModal } from "../../../widgets/ListPickerModal";
import { ReminderAction, useReminder } from "../../saved/components/ReminderAction";
import type { Suggestion } from "../../../shared/lib/release";
import type { ListType } from "../../../shared/types/releases";
import { copy } from "../../../shared/lib/strings";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { Icon } from "../../../shared/ui/Icon";
import {
  spotlightReleaseAt,
  useSpotlightDetails,
} from "../hooks/useSpotlightDetails";
import { HeroCountdown } from "./HeroCountdown";
import { HeroDiscoveryBar } from "./HeroDiscoveryBar";

type Props = {
  userId?: string;
  savedLoaded?: boolean;
  spotlight: Suggestion | null;
  /** Everything else the home page loaded, for the "surprise me" die. */
  getListTypes: (suggestion: Suggestion) => ListType[];
  onChangeLists: (suggestion: Suggestion, next: ListType[], releaseAt?: number | null) => unknown;
};

export function HomeHero({
  userId,
  savedLoaded = true,
  spotlight,
  getListTypes,
  onChangeLists,
}: Props) {
  const [picking, setPicking] = useState(false);
  const { toggle, feedback } = useReminder(userId);
  const { data: details } = useSpotlightDetails(spotlight);
  const releaseAt = spotlightReleaseAt(details);

  if (!spotlight) {
    return null;
  }

  const lists = getListTypes(spotlight);
  const changeLists = (next: ListType[]) =>
    releaseAt
      ? onChangeLists(spotlight, next, releaseAt)
      : onChangeLists(spotlight, next);
  // Full-bleed art needs the untouched upload: the w780 variant is a card size
  // and visibly falls apart stretched across a wide screen.
  const backdrop = details?.backdropLargeUrl ?? details?.backdropUrl ?? "";
  // Until /details answers, the only art the home payload carries is a poster.
  // Stretching a portrait poster across the hero looked like a broken image, so
  // it stands in blurred — a colour wash that reads as loading, not as a bug.
  const placeholder = backdrop ? "" : spotlight.posterUrl ?? "";

  const mediaLabel =
    spotlight.mediaType === "movie" ? copy.mediaType.movie : copy.mediaType.series;

  // Meta chips are whatever the API actually knows: the type is always there,
  // the rest appear as /details fills in.
  const metaChips = [
    mediaLabel.toUpperCase(),
    spotlight.year,
    details?.networks?.[0],
    details?.genres?.slice(0, 2).join(" · "),
  ].filter((chip): chip is string => Boolean(chip));

  return (
    <>
      {feedback}
      <div className="calendar-picker">
        <ListPickerModal
          modal
          subject={spotlight.title}
          isOpen={picking}
          selected={lists}
          onClose={() => setPicking(false)}
          onChange={changeLists}
        />
      </div>
      <section className="home-hero hero-bleed" aria-labelledby="home-hero-title">
        <div className="home-hero__media" aria-hidden="true">
          {backdrop ? (
            <CoverImage
              src={backdrop}
              alt=""
              sizes="100vw"
              priority
              ariaHidden
              className="home-hero__image"
            />
          ) : placeholder ? (
            <CoverImage
              src={placeholder}
              alt=""
              sizes="100vw"
              priority
              ariaHidden
              className="home-hero__image home-hero__image--placeholder"
            />
          ) : null}
          <span className="home-hero__scrim" />
        </div>

        <div className="home-hero__inner">
          <div className="home-hero__body">
            <div className="home-hero__copy">
              <p className="home-hero__badge">
                <Icon name="flame" size={14} />
                <span>ГОЛОВНА ПРЕМʼЄРА СЕЗОНУ</span>
              </p>

              <h2 id="home-hero-title" className="home-hero__title">
                <Link href={`/title/${spotlight.mediaType}/${spotlight.id}`}>
                  {spotlight.title}
                </Link>
              </h2>

              <ul className="home-hero__meta">
                {metaChips.map((chip) => (
                  <li key={chip}>{chip}</li>
                ))}
              </ul>

              {details?.overview ? (
                <p className="home-hero__overview">{details.overview}</p>
              ) : null}

              <div className="home-hero__cta">
                <ReminderAction
                  className="home-hero__cta-primary"
                  lists={lists}
                  ready={savedLoaded && Boolean(spotlight.id)}
                  onClick={() => toggle(
                    spotlight,
                    lists,
                    changeLists,
                    () => setPicking(true),
                  )}
                />
                <Link
                  href={`/title/${spotlight.mediaType}/${spotlight.id}`}
                  className="home-hero__cta-secondary"
                >
                  <Icon name="play" size={18} />
                  <span>Детальніше</span>
                </Link>
              </div>
            </div>

            <HeroCountdown details={details ?? null} releaseAt={releaseAt} />
          </div>

          <HeroDiscoveryBar />
        </div>
      </section>
    </>
  );
}
