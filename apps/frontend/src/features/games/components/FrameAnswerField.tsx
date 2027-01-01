"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { useDebouncedValue } from "../../../shared/hooks/useDebouncedValue";
import { useSuggestions } from "../../../shared/hooks/useSuggestions";
import type { FrameGuess } from "../frameRules";

const noop = () => undefined;

type Props = {
  tried: number[];
  onPick: (guess: FrameGuess) => void;
};

/** Combobox over the site's title search; only films can be picked. */
export function FrameAnswerField({ tried, onPick }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const { suggestions, isFetching } = useSuggestions(query, null, noop);
  // Until the delayed search catches up, the suggestions belong to an earlier
  // text. Must stay after useSuggestions, so that its delay ends first.
  const behind = useDebouncedValue(query.trim(), 250) !== query.trim();
  const pending = behind || isFetching;
  const films = behind ? [] : suggestions.filter((item) => item.mediaType === "movie");
  const typed = query.trim().length >= 2;
  const listed = open && typed && films.length > 0;

  useEffect(() => {
    if (active >= 0) {
      document.getElementById(`frame-option-${active}`)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [active]);

  const pick = (index: number) => {
    const film = films[index];
    if (!film) return;
    setQuery("");
    setOpen(false);
    setActive(-1);
    onPick({ tmdbId: film.id, title: film.title, year: film.year });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => {
        if (!films.length) return -1;
        if (index < 0) return step > 0 ? 0 : films.length - 1;
        return (index + step + films.length) % films.length;
      });
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (listed) pick(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (listed) {
        setOpen(false);
        setActive(-1);
      } else {
        setQuery("");
      }
    }
  };

  const note = !typed
    ? ""
    : films.length
      ? `Знайдено фільмів: ${films.length}`
      : pending
        ? "Шукаємо…"
        : "Підказок немає. Спробуй іншу назву або трохи пізніше.";

  return (
    <div className="framegame__field">
      <label htmlFor="frame-answer">Назва фільму</label>
      <input
        id="frame-answer"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={listed}
        aria-controls="frame-options"
        aria-activedescendant={listed && active >= 0 ? `frame-option-${active}` : undefined}
        autoComplete="off"
        placeholder="Почни писати назву"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        onFocus={() => setOpen(true)}
      />
      <ul id="frame-options" role="listbox" aria-label="Фільми" hidden={!listed}>
        {listed
          ? films.map((film, index) => (
              <li
                key={film.id}
                id={`frame-option-${index}`}
                role="option"
                aria-selected={index === active}
                // Keeps focus in the field while an option is pressed.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(index)}
              >
                <span>{film.title}</span>
                <small>
                  {[film.year, tried.includes(film.id) ? "вже пробував" : ""].filter(Boolean).join(" · ")}
                </small>
              </li>
            ))
          : null}
      </ul>
      <p className={films.length ? "visually-hidden" : "framegame__note"} role="status">
        {open || pending ? note : ""}
      </p>
    </div>
  );
}
