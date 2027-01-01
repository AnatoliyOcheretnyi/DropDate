"use client";

import Link from "next/link";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { useSavedReleases } from "../hooks/useSavedReleases";
import { savedMediaType, savedMetaLine } from "../utils/savedPresentation";

const SHOWN = 6;

type Props = {
  /** Say that nothing is saved yet; without it an empty list takes no room. */
  showEmpty?: boolean;
};

/** What this browser keeps for a guest, latest first. */
export function GuestSavedList({ showEmpty = false }: Props) {
  const { saved, isReady } = useSavedReleases();
  // Not read yet is not the same as empty.
  if (!isReady || (!saved.length && !showEmpty)) return null;

  const latest = [...saved]
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, SHOWN);

  return (
    <section className="guest-saved" aria-labelledby="guest-saved-title">
      <h2 id="guest-saved-title">Збережено в цьому браузері</h2>
      {latest.length ? (
        <>
          <ul>
            {latest.map((item) => (
              <li key={item.id}>
                <Link href={`/title/${savedMediaType(item)}/${item.tmdbId}`}>
                  <span className="guest-saved__poster" aria-hidden="true">
                    {item.posterUrl ? (
                      <CoverImage src={item.posterUrl} alt="" sizes="92px" ariaHidden />
                    ) : (
                      item.title.slice(0, 1)
                    )}
                  </span>
                  <span className="guest-saved__text">
                    <strong>{item.title}</strong>
                    <span>{savedMetaLine(item)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <Link href="/saved" className="guest-state__button">
            Мій список →
          </Link>
        </>
      ) : (
        <>
          <p>Тут зʼявиться те, що ти збережеш. Для цього акаунт не потрібен.</p>
          <Link href="/search" className="guest-state__button">
            Знайти фільм чи серіал
          </Link>
        </>
      )}
    </section>
  );
}
