"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Suggestion } from "../shared/lib/release";
import { copy } from "../shared/lib/strings";
import { useSuggestions } from "../shared/hooks/useSuggestions";
import { PeopleSuggestions } from "../shared/ui/PeopleSuggestions";
import { Suggestions } from "../shared/ui/Suggestions";
import { useSavedReleases } from "../features/saved/hooks/useSavedReleases";

// On the results page the field starts with what is being looked at.
const initialQuery = () =>
  window.location.pathname === "/search"
    ? new URLSearchParams(window.location.search).get("query") ?? ""
    : "";

export function SearchOverlay({ onClose }: { onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const router = useRouter();
  const [title, setTitle] = useState(initialQuery);
  const { isSuggestionSaved } = useSavedReleases();
  const {
    suggestions,
    people,
    isFetching: isFetchingSuggestions,
  } = useSuggestions(title, null, () => undefined);

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed) {
      go(`/search?query=${encodeURIComponent(trimmed)}`);
    }
  };

  useEffect(() => {
    // Focus goes back to whatever opened the search.
    const opener = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    inputRef.current?.select();
    document.body.classList.add("no-scroll");
    return () => {
      document.body.classList.remove("no-scroll");
      opener?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      // Tab stays inside: the page under the overlay cannot be seen.
      const stops = formRef.current?.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]), input"
      );
      if (!stops?.length) {
        return;
      }
      const first = stops[0];
      const last = stops[stops.length - 1];
      const active = document.activeElement;
      if (!formRef.current?.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <button
        type="button"
        className="search-backdrop"
        tabIndex={-1}
        aria-label={copy.header.searchCloseLabel}
        onClick={onClose}
      />
      <form
        ref={formRef}
        className="search-overlay"
        onSubmit={onSubmit}
        role="dialog"
        aria-modal="true"
        aria-label={copy.header.searchOpenLabel}
      >
        <div className="search-overlay-row">
          <div className="search-overlay-field">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm0-2a9 9 0 1 0 5.66 15.99l4.68 4.68 1.41-1.41-4.68-4.68A9 9 0 0 0 11 2Z"
                fill="currentColor"
              />
            </svg>
            <input
              ref={inputRef}
              type="text"
              placeholder={copy.header.searchPlaceholder}
              aria-label={copy.header.searchPlaceholder}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="search-overlay-close"
            aria-label={copy.header.searchCloseLabel}
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6 6.4 5Z"
                fill="currentColor"
              />
            </svg>
          </button>
          <button
            type="submit"
            className="search-overlay-submit"
            disabled={title.trim().length === 0}
          >
            {copy.header.searchSubmit}
          </button>
        </div>
        {isFetchingSuggestions && <p className="hint">{copy.header.suggestionsLoading}</p>}
        {people.length > 0 || suggestions.length > 0 ? (
          <div className="search-results-stack">
            <PeopleSuggestions
              people={people}
              onSelect={(person) => go(`/person/${person.id}`)}
            />
            <Suggestions
              suggestions={suggestions}
              isSaved={isSuggestionSaved}
              onSelect={(item: Suggestion) =>
                go(`/title/${item.mediaType}/${item.id}`)
              }
            />
          </div>
        ) : null}
      </form>
    </>
  );
}
