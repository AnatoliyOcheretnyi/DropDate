"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { track } from "../../../shared/lib/analytics";
import { currentSurface } from "../../../shared/lib/analyticsSurface";
import type { ReleaseInfo, Suggestion } from "../../../shared/lib/release";
import type { ListType } from "../../../shared/types/releases";
import { useUnsavedItems } from "../../../shared/lib/unsavedItems";
import { useAuth } from "../../../shared/state/auth";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { PickCard } from "../../../shared/ui/PickCard";
import { ListPickerModal } from "../../../widgets/ListPickerModal";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import {
  useTastePosters,
  useTasteRecommendations,
} from "../hooks/useTastePicker";
import { TASTE_PICKS_LIMIT, tasteKey } from "../store/tastePicks";
import { RECOMMENDATION_COUNT, suggestionKey } from "../utils/tastePicker";

/** Below this the person is told that there are few, and how to get more. */
const FEW = 4;

const toRelease = (item: Suggestion): ReleaseInfo => ({
  title: item.title,
  type: item.mediaType === "movie" ? "movie" : "series",
  nextRelease: "",
  source: "tmdb",
  posterUrl: item.posterUrl,
  status: "released",
});

/** «Обери три улюблені»: something useful before there is an account. */
export function TastePicker() {
  const { user, isLoading } = useAuth();
  // Nothing is picked in an account's name: it has its own calibration.
  if (isLoading || user) return null;
  return <GuestTastePicker />;
}

function GuestTastePicker() {
  const router = useRouter();
  const headingId = useId();
  const resultId = useId();
  const fullId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const focusResult = useRef(false);
  const countedStart = useRef(false);
  // Set by the button, until the advice it asked for is on screen.
  const countShown = useRef(false);
  const [openList, setOpenList] = useState<string | null>(null);
  const posters = useTastePosters();
  const { picks } = posters;
  const advice = useTasteRecommendations(picks);
  const { getListTypes, setSuggestionLists, isSavedLoaded } =
    useSavedReleases();

  const found = useMemo(
    () => advice.recommendations.map(({ item }) => item),
    [advice.recommendations],
  );
  const because = useMemo(
    () =>
      new Map(
        advice.recommendations.map((entry) => [
          suggestionKey(entry.item),
          entry.because,
        ]),
      ),
    [advice.recommendations],
  );
  // A card saved from here keeps its place, with its new list badge.
  const { items: unsaved } = useUnsavedItems(found, getListTypes, {
    resetKey: advice.key,
    isReady: isSavedLoaded,
  });
  const shown = unsaved.slice(0, RECOMMENDATION_COUNT);
  const waiting = advice.isLoading || (!advice.isError && !isSavedLoaded);

  useEffect(() => {
    if (!advice.active) {
      countShown.current = false;
    } else if (countShown.current && !waiting && !advice.isError && shown.length) {
      countShown.current = false;
      track("taste_picks_shown", {
        ...currentSurface(true),
        count: shown.length,
      });
    }
  });

  useEffect(() => {
    if (!advice.active) {
      focusResult.current = false;
    } else if (focusResult.current && !waiting) {
      focusResult.current = false;
      resultRef.current?.focus();
    }
  });

  const picked = new Set(picks.map(tasteKey));
  const full = picks.length >= TASTE_PICKS_LIMIT;

  // One region that is always in the page: one born with its text is not read.
  let announcement = "";
  if (posters.isLoading) announcement = "Завантажуємо постери…";
  else if (advice.active && waiting) announcement = "Шукаємо поради…";
  else if (advice.active && !advice.isError)
    announcement = [
      shown.length ? `Порад: ${shown.length}.` : "Нових порад немає.",
      advice.isPartial
        ? "Не для всього обраного вдалося отримати поради."
        : "",
    ]
      .join(" ")
      .trim();

  const changePicks = () => {
    advice.reset();
    headingRef.current?.focus();
  };

  return (
    <section className="taste-picker" aria-labelledby={headingId}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1}>
        Обери три улюблені
      </h2>
      <p className="taste-picker__note">
        Познач від одного до трьох, і ми покажемо схоже.
      </p>

      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      {posters.isLoading && (
        <p className="taste-picker__note" aria-hidden="true">
          Завантажуємо постери…
        </p>
      )}
      {(posters.isError || posters.isEmpty) && (
        <div className="taste-picker__state" role="alert">
          <p>
            {posters.isError
              ? "Не вдалося завантажити постери."
              : "Поки нема з чого обрати."}
          </p>
          <button
            type="button"
            className="taste-picker__button"
            onClick={() => {
              // This button goes away while the answer is on its way.
              headingRef.current?.focus();
              posters.retry();
            }}
          >
            Спробувати ще
          </button>
        </div>
      )}

      {posters.grid.length > 0 && (
        <ul className="taste-picker__grid">
          {posters.grid.map((item) => {
            const pressed = picked.has(suggestionKey(item));
            return (
              <li key={suggestionKey(item)}>
                <button
                  type="button"
                  className="taste-picker__poster"
                  aria-pressed={pressed}
                  // Still reachable by keyboard, so that the reason is heard.
                  aria-disabled={full && !pressed ? true : undefined}
                  aria-describedby={full && !pressed ? fullId : undefined}
                  onClick={() => {
                    if (full && !pressed) return;
                    if (!picks.length && !pressed && !countedStart.current) {
                      countedStart.current = true;
                      track("taste_picks_started", currentSurface(true));
                    }
                    advice.reset();
                    posters.toggle(item);
                  }}
                >
                  <span className="taste-picker__art">
                    {item.posterUrl ? (
                      <CoverImage
                        src={item.posterUrl}
                        alt=""
                        sizes="(max-width: 639px) 33vw, 160px"
                        ariaHidden
                      />
                    ) : null}
                  </span>
                  <span className="taste-picker__title">{item.title}</span>
                  {item.year ? (
                    <span className="taste-picker__year">{item.year}</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="taste-picker__actions">
        {posters.grid.length > 0 && (
          <button
            type="button"
            className="taste-picker__button"
            aria-busy={posters.isLoadingMore}
            onClick={posters.showOthers}
          >
            Показати інші
          </button>
        )}
        {posters.moreFailed && (
          <p className="taste-picker__note" role="alert">
            Не вдалося завантажити інші. Спробуй ще раз.
          </p>
        )}
        <p className="taste-picker__count" role="status">
          <span className="visually-hidden">Обрано </span>
          {picks.length} із {TASTE_PICKS_LIMIT}
        </p>
        {full && (
          <p className="taste-picker__note" id={fullId}>
            Обрано три. Щоб узяти інший, зніми один з обраних.
          </p>
        )}
        <button
          type="button"
          className="taste-picker__button taste-picker__button--primary"
          disabled={!picks.length}
          onClick={() => {
            focusResult.current = true;
            // Advice already on screen has been counted.
            if (!advice.active) countShown.current = true;
            advice.ask();
          }}
        >
          Показати, що мені сподобається
        </button>
        <p className="taste-picker__note">Без реєстрації</p>
      </div>

      {advice.active && (
        <div className="taste-picker__result" aria-busy={waiting}>
          <h3 id={resultId} ref={resultRef} tabIndex={-1}>
            Тобі може сподобатись
          </h3>
          {waiting ? (
            <p className="taste-picker__note" aria-hidden="true">
              Шукаємо поради…
            </p>
          ) : advice.isError ? (
            <div className="taste-picker__state" role="alert">
              <p>Не вдалося завантажити поради.</p>
              <button
                type="button"
                className="taste-picker__button"
                onClick={() => {
                  focusResult.current = true;
                  resultRef.current?.focus();
                  advice.retry();
                }}
              >
                Спробувати ще
              </button>
            </div>
          ) : (
            <>
              {advice.isPartial && (
                <div className="taste-picker__state">
                  <p>Не для всього обраного вдалося отримати поради.</p>
                  <button
                    type="button"
                    className="taste-picker__button"
                    onClick={() => {
                      resultRef.current?.focus();
                      advice.retry();
                    }}
                  >
                    Спробувати ще
                  </button>
                </div>
              )}
              {shown.length > 0 && (
                <ul
                  className="taste-picker__results"
                  aria-labelledby={resultId}
                >
                  {shown.map((item) => {
                    const key = suggestionKey(item);
                    const lists = getListTypes(item);
                    return (
                      <li key={key}>
                        <PickCard
                          item={{ ...item, tmdbId: item.id }}
                          onDetails={() =>
                            router.push(`/title/${item.mediaType}/${item.id}`)
                          }
                          meta={
                            <>
                              {item.year ? <span>{item.year}</span> : null}
                              <span className="mood-card-reason">
                                Бо тобі подобається «{because.get(key)}»
                              </span>
                            </>
                          }
                          secondaryAction={
                            <div className="list-picker mood-card-picker">
                              <button
                                type="button"
                                className={`list-picker__button list-picker__button--compact${
                                  lists.length > 0 ? " is-active" : ""
                                }`}
                                onClick={() =>
                                  setOpenList((current) =>
                                    current === key ? null : key,
                                  )
                                }
                              >
                                {lists.length > 0 ? (
                                  <>
                                    <span className="list-picker__check">
                                      ✓
                                    </span>
                                    <span>Списки · {lists.length}</span>
                                  </>
                                ) : (
                                  <span>+ У список</span>
                                )}
                              </button>
                              <ListPickerModal
                                isOpen={openList === key}
                                selected={lists}
                                onClose={() => setOpenList(null)}
                                onChange={(next: ListType[]) =>
                                  void setSuggestionLists(
                                    item,
                                    next,
                                    toRelease(item),
                                  )
                                }
                              />
                            </div>
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
              {shown.length < FEW && (
                <div className="taste-picker__state">
                  <p>
                    {shown.length
                      ? "Порад поки мало. Обери інше, і їх може стати більше."
                      : "Нових порад під такий вибір поки немає. Обери інше."}
                  </p>
                  <button
                    type="button"
                    className="taste-picker__button"
                    onClick={changePicks}
                  >
                    Змінити вибір
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
