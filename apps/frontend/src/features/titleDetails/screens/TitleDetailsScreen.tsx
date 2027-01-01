"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AppPageShell } from "../../../widgets/AppPageShell";
import { SearchResultsGrid } from "../../../widgets/SearchResultsGrid";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { ToastStack } from "../../../shared/ui/ToastStack";
import { getReleaseStatusLabel } from "../../../shared/lib/release";
import { copy } from "../../../shared/lib/strings";
import { TitleDetailsHero } from "../components/TitleDetailsHero";
import { TitleDetailsInfoPanels } from "../components/TitleDetailsInfoPanels";
import { CastSlider } from "../components/CastSlider";
import { Reveal } from "../components/Reveal";
import { useTitleDetails } from "../hooks/useTitleDetails";
import { WatchProvidersPanel } from "../components/WatchProvidersPanel";
import { RecommendToFriend } from "../components/RecommendToFriend";
import { EpisodeTracker } from "../components/EpisodeTracker";
import { AddToSharedList } from "../components/AddToSharedList";
import { useAuth } from "../../../shared/state/auth";

type Props = {
  /** Takes the place of the skeleton until the first data arrives. */
  initialContent?: ReactNode;
};

export function TitleDetailsScreen({ initialContent }: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const {
    blurTimeoutRef,
    currentListTypes,
    currentRelease,
    details,
    dismissToast,
    error,
    formatDate,
    getListTypes,
    handleListChange,
    handleNav,
    handleRatingChange,
    handleRecommendationListChange,
    handleSearchClose,
    handleSearchSubmit,
    handleSearchToggle,
    handleSuggestionSelect,
    handleWatchCountChange,
    isFetchingSuggestions,
    isLoading,
    isSearchOpen,
    isSuggestionSaved,
    localRating,
    localWatchCount,
    metaRows,
    recommendations,
    savedCount,
    setIsInputFocused,
    setTitle,
    statusListType,
    suggestions,
    title,
    toasts,
    yearFromDate,
  } = useTitleDetails();

  const releaseStatus = currentRelease
    ? getReleaseStatusLabel(currentRelease.status, currentRelease.type)
    : null;

  // Full-bleed art, same as the home hero: the card-sized w780 variant is
  // visibly soft stretched across the page.
  const pageBackdrop = details?.backdropLargeUrl ?? details?.backdropUrl ?? "";

  return (
    <main className="page page--details">
      {details ? (
        <div
          className={`details-page-backdrop${
            pageBackdrop ? "" : " details-page-backdrop--empty"
          }`}
          aria-hidden="true"
        >
          {pageBackdrop ? (
            <CoverImage
              src={pageBackdrop}
              alt=""
              sizes="100vw"
              priority
              ariaHidden
            />
          ) : null}
        </div>
      ) : null}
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
          onFocus: () => setIsInputFocused(true),
          onBlur: () => {
            blurTimeoutRef.current = setTimeout(() => {
              setIsInputFocused(false);
            }, 150);
          },
          suggestions,
          isFetchingSuggestions,
          onSuggestionSelect: handleSuggestionSelect,
          isSuggestionSaved,
        }}
      >
        <div className="details-page-layer">
          {isLoading && !details ? (
            initialContent ?? (
              <>
                <section className="details-hero details-hero--skeleton">
                  <div className="details-inner">
                    <div className="details-layout">
                      <div className="details-main">
                        <div className="skeleton-line skeleton-line--tiny skeleton-block" />
                        <div className="skeleton-line skeleton-line--title skeleton-block" />
                        <div className="skeleton-line skeleton-line--subtitle skeleton-block" />
                        <div className="skeleton-line skeleton-block" />
                        <div className="skeleton-line skeleton-block" />
                        <div className="skeleton-line skeleton-line--short skeleton-block" />
                        <div className="skeleton-button skeleton-block" />
                      </div>
                      <div className="details-release-panel skeleton-block" />
                    </div>
                  </div>
                </section>
                <section className="details-body details-section">
                  <div className="details-info-card skeleton-block" />
                  <div className="details-info-card skeleton-block" />
                </section>
                <section className="details-cast details-section">
                  <div className="cast-slider">
                    {Array.from({ length: 8 }).map((_, index) => (
                      <div key={index} className="cast-card cast-card--skeleton">
                        <div className="cast-card-photo skeleton-block" />
                        <div className="skeleton-line skeleton-line--short skeleton-block" />
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )
          ) : details ? (
            <>
              <TitleDetailsHero
                details={details}
                currentListTypes={currentListTypes}
                currentRelease={currentRelease}
                releaseStatus={releaseStatus}
                onBack={() => router.back()}
                onListChange={handleListChange}
                formatDate={formatDate}
                yearFromDate={yearFromDate}
              />
              <Reveal className="details-order-rest">
                <TitleDetailsInfoPanels
                  metaRows={metaRows}
                  statusListType={statusListType}
                  canRate={Boolean(user)}
                  localRating={localRating}
                  localWatchCount={localWatchCount}
                  onRatingChange={handleRatingChange}
                  onWatchCountChange={handleWatchCountChange}
                />
              </Reveal>
              <Reveal className="details-order-rest">
                <EpisodeTracker details={details} />
              </Reveal>
              <Reveal className="details-order-watch">
                <WatchProvidersPanel providers={details.watchProviders} />
              </Reveal>
              {details.mediaType === "movie" ? (
                <Reveal className="details-order-rest">
                  <div className="tonight-bar details-section">
                    <Link href={`/world?country=${details.originCountry?.includes("JP") ? "KR" : "JP"}&mode=personal&seed=${details.id}&intent=${encodeURIComponent("Схожі теми з іншої кінотрадиції")}`}>
                      Цей, але з іншої країни ↗
                    </Link>
                  </div>
                </Reveal>
              ) : null}
              <Reveal className="details-recommend-row details-order-rest">
                <RecommendToFriend details={details} />
              </Reveal>
              <div className="details-order-rest">
                <AddToSharedList details={details} />
              </div>
              {details.cast && details.cast.length > 0 ? (
                <Reveal className="details-order-cast">
                  <CastSlider cast={details.cast} />
                </Reveal>
              ) : null}
            </>
          ) : null}

          {error ? <p className="hint details-error">{error}</p> : null}

          {recommendations.length > 0 ? (
            <Reveal className="details-order-rest">
              <section className="details-recs details-section">
                <SearchResultsGrid
                  items={recommendations}
                  isLoading={isLoading}
                  getListTypes={getListTypes}
                  onChangeLists={handleRecommendationListChange}
                  title={copy.sections.similarTitles}
                />
              </section>
            </Reveal>
          ) : null}
        </div>

        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </AppPageShell>
    </main>
  );
}
