"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { backendFetch } from "../../../shared/api/backendFetch";
import type { Suggestion } from "../../../shared/lib/release";
import { AppPageShell } from "../../../widgets/AppPageShell";
import { SearchResultsGrid } from "../../../widgets/SearchResultsGrid";
import { copy } from "../../../shared/lib/strings";
import { useSearchPage } from "../hooks/useSearchPage";
import { SearchPeopleStrip } from "../components/SearchPeopleStrip";

export function SearchScreen() {
  const [sort, setSort] = useState<"relevance" | "year" | "title">(
    "relevance"
  );
  const {
    allResults,
    blurTimeoutRef,
    currentQuery,
    error,
    filter,
    filteredResults,
    getListTypes,
    handleLoadMore,
    handleNav,
    handleResultListChange,
    handleSearchClose,
    handleSearchSubmit,
    handleSearchToggle,
    handleSelect,
    handleSuggestionSelect,
    isFetchingSuggestions,
    isLoading,
    isSearchOpen,
    isSuggestionSaved,
    page,
    people,
    person,
    personTitles,
    savedCount,
    setFilter,
    setTitle,
    suggestions,
    title,
    totalPages,
  } = useSearchPage();
  const popular = useQuery({
    queryKey: ["home-chart", "popular"],
    enabled: !currentQuery,
    staleTime: 10 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const response = await backendFetch("/api/popular?limit=10", { signal });
      if (!response.ok) throw new Error("Чарт тимчасово недоступний");
      const data = (await response.json()) as { movies: Suggestion[] };
      return { items: data.movies, period: "popular" as const };
    },
  });
  const noMatches = currentQuery && !isLoading && !error &&
    !allResults.length && !people.length && !personTitles.length;
  const sortedResults = useMemo(() => {
    if (sort === "relevance") {
      return filteredResults;
    }
    return [...filteredResults].sort((first, second) => {
      if (sort === "title") {
        return first.title.localeCompare(second.title, "uk");
      }
      return Number(second.year || 0) - Number(first.year || 0);
    });
  }, [filteredResults, sort]);
  const movieCount = allResults.filter(
    (item) => item.mediaType === "movie"
  ).length;
  const seriesCount = allResults.filter(
    (item) => item.mediaType === "tv"
  ).length;

  return (
    <Suspense fallback={<main className="page" />}>
      <main className="page page--search">
        <AppPageShell
          active="home"
          savedCount={savedCount}
          onChange={handleNav}
          isSearchOpen={isSearchOpen}
          onSearchToggle={handleSearchToggle}
          onSearchClose={handleSearchClose}
          searchOverlay={{
            title,
            isLoading,
            isOpen: isSearchOpen,
            onClose: handleSearchClose,
            onChange: setTitle,
            onSubmit: handleSearchSubmit,
            onFocus: () => undefined,
            onBlur: () => {
              blurTimeoutRef.current = setTimeout(() => {}, 150);
            },
            suggestions,
            isFetchingSuggestions,
            onSuggestionSelect: handleSuggestionSelect,
            isSuggestionSaved,
          }}
        >

        <section className="search-hero">
          <div className="search-hero-copy">
            <p className="eyebrow">Пошук у каталозі</p>
            <h1>
              {currentQuery ? (
                <>
                  Результати для <span>«{currentQuery}»</span>
                </>
              ) : (
                "Знайди наступний фільм чи серіал"
              )}
            </h1>
            <p>
              Фільми й серіали в одному місці. Відкрий сторінку, перевір дату
              релізу та додай до свого списку.
            </p>
          </div>
          <form className="search-page-form" onSubmit={handleSearchSubmit}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm0-2a9 9 0 1 0 5.66 15.99l4.68 4.68 1.41-1.41-4.68-4.68A9 9 0 0 0 11 2Z"
                fill="currentColor"
              />
            </svg>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Назва фільму або серіалу"
              aria-label="Назва фільму або серіалу"
            />
            <button type="submit" disabled={!title.trim() || isLoading}>
              Знайти
            </button>
          </form>
        </section>

        {(!currentQuery || noMatches) && (
          <section className="search-paths">
            {noMatches && (
              <p role="status">
                Нічого не знайшли. Перевір написання назви або спробуй описати сюжет.
              </p>
            )}
            <Link href="/mood">За настроєм</Link>
            <Link href={currentQuery ? `/vibe?q=${encodeURIComponent(currentQuery)}` : "/vibe"}>
              Описати словами
            </Link>
          </section>
        )}

        {!currentQuery && (
          <SearchResultsGrid
            title="Популярне зараз"
            items={popular.data?.items.slice(0, 10) ?? []}
            isLoading={popular.isLoading}
            getListTypes={getListTypes}
            onSelect={handleSelect}
            onChangeLists={handleResultListChange}
            showEmpty
            emptyLabel="Популярні назви зараз недоступні. Спробуй пошук за назвою."
          />
        )}

        {allResults.length > 0 && (
        <div className="search-toolbar">
          <div className="search-filters" aria-label="Тип контенту">
            <button
              type="button"
              className={`filter-chip${filter === "all" ? " active" : ""}`}
              onClick={() => setFilter("all")}
            >
              <span>{copy.filters.all}</span>
              <strong>{allResults.length}</strong>
            </button>
            <button
              type="button"
              className={`filter-chip${filter === "movie" ? " active" : ""}`}
              onClick={() => setFilter("movie")}
            >
              <span>{copy.filters.onlyMovies}</span>
              <strong>{movieCount}</strong>
            </button>
            <button
              type="button"
              className={`filter-chip${filter === "tv" ? " active" : ""}`}
              onClick={() => setFilter("tv")}
            >
              <span>{copy.filters.onlySeries}</span>
              <strong>{seriesCount}</strong>
            </button>
          </div>
          <label className="search-sort">
            <span>Сортування</span>
            <select
              value={sort}
              onChange={(event) =>
                setSort(event.target.value as typeof sort)
              }
            >
              <option value="relevance">За релевантністю</option>
              <option value="year">Спочатку нові</option>
              <option value="title">За назвою</option>
            </select>
          </label>
        </div>

        )}

        {error ? <div className="search-state search-state--error">{error}</div> : null}

        <SearchPeopleStrip people={people} />

        {person && personTitles.length > 0 ? (
          <SearchResultsGrid
            items={personTitles}
            isLoading={false}
            onSelect={handleSelect}
            getListTypes={getListTypes}
            onChangeLists={handleResultListChange}
            title={`Фільмографія · ${person.name}`}
          />
        ) : null}

        <SearchResultsGrid
          items={sortedResults}
          isLoading={isLoading}
          onSelect={handleSelect}
          getListTypes={getListTypes}
          onChangeLists={handleResultListChange}
          title={copy.sections.searchResults}
          emptyLabel="За цим фільтром нічого немає. Вибери інший тип контенту."
          showEmpty={allResults.length > 0}
        />

        {page < totalPages && (
          <button
            type="button"
            className="load-more"
            onClick={handleLoadMore}
            disabled={isLoading}
          >
            {isLoading ? copy.hints.loadingResults : copy.actions.loadMore}
          </button>
        )}
        </AppPageShell>
      </main>
    </Suspense>
  );
}
