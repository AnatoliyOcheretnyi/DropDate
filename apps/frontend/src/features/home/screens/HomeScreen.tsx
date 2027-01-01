"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Suggestion } from "../../../shared/lib/release";
import type { ListType } from "../../../shared/types/releases";
import { AppPageShell } from "../../../widgets/AppPageShell";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { useAuth } from "../../../shared/state/auth";
import { useRecommendations } from "../hooks/useRecommendations";
import { useHomeSections } from "../hooks/useHomeSections";
import { toDateKey } from "../../calendar/utils/localDay";
import { HomeRails } from "../components/HomeRails";
import { HomeHero } from "../components/HomeHero";
import { DiscoverySection } from "../components/DiscoverySection";
import { HomeCalendar } from "../components/HomeCalendar";
import { NewReleases } from "../components/NewReleases";
import { UpcomingRail } from "../components/UpcomingRail";
import { TopTen } from "../components/TopTen";
import { PersonalCollection } from "../components/PersonalCollection";
import { TasteChips } from "../components/TasteChips";
import { Reveal } from "../../../shared/ui/Reveal";
import { DailyPickCard, DailyPickEmpty } from "../components/DailyPickCard";
import { useDailyPick } from "../hooks/useDailyPick";
import { HomeTasteSurvey } from "../components/TasteOnboarding";
import { TonightPicker } from "../components/TonightPicker";
import { ContinueWatching } from "../components/ContinueWatching";
import { useToasts } from "../../../shared/hooks/useToasts";
import { ToastStack } from "../../../shared/ui/ToastStack";

type Props = {
  sections: {
    upcoming: Suggestion[];
    popularMovies: Suggestion[];
    popularSeries: Suggestion[];
    topRated: Suggestion[];
  };
};

const uniqueSuggestions = (items: Suggestion[]) => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.mediaType}-${item.id}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

function SavedRedirect() {
  const router = useRouter();
  const searchParams = useSearchParams();
  useEffect(() => {
    if (searchParams.get("view") === "saved") {
      router.push("/saved");
    }
  }, [searchParams, router]);
  return null;
}

export function HomeScreen({ sections }: Props) {
  const { toasts, pushToast, dismissToast } = useToasts();
  const { saved, getListTypes, setSuggestionLists, isSavedLoaded } =
    useSavedReleases();
  const { user } = useAuth();
  const isSignedIn = Boolean(user);

  const handleChangeLists = useCallback(
    (suggestion: Suggestion, next: ListType[], releaseAt?: number | null) => {
      const nextRelease = releaseAt ? toDateKey(new Date(releaseAt)) : "";
      return setSuggestionLists(suggestion, next, {
        title: suggestion.title,
        type: suggestion.mediaType === "movie" ? "movie" : "series",
        nextRelease,
        source: "tmdb",
        posterUrl: suggestion.posterUrl,
        status: nextRelease > toDateKey(new Date()) ? "upcoming" : "released",
      });
    },
    [setSuggestionLists],
  );
  const {
    itemsWithReasons: recommendationsWithReasons,
    isLoading: isRecommendationsLoading,
    isRefreshing: isRecommendationsRefreshing,
    refresh: refreshRecommendations,
    sendFeedback,
    novelty,
    setNovelty,
    exclude,
    exhausted,
    restart,
    error: recommendationsError,
  } = useRecommendations();
  const {
    pick: dailyPick,
    state: dailyPickState,
    isEmpty: isDailyPickEmpty,
    isUnavailable: isDailyPickUnavailable,
    retry: retryDailyPick,
    isRetrying: isRetryingDailyPick,
    isUpdating: isUpdatingDailyPick,
    reveal: revealDailyPick,
    setAction: setDailyPickAction,
  } = useDailyPick();
  const homeSectionsQuery = useHomeSections(sections);
  const sectionState = homeSectionsQuery.data ?? sections;

  // The cold-start overlay invalidates queries once the backend wakes, so the
  // rails just follow the query's own fetching state.
  const isTrendingRefreshing = homeSectionsQuery.isFetching;

  const heroItems = useMemo(
    () =>
      uniqueSuggestions([
        ...sectionState.upcoming,
        ...sectionState.popularMovies,
        ...sectionState.popularSeries,
        ...sectionState.topRated,
      ]),
    [sectionState],
  );
  const spotlight = heroItems[0] ?? null;

  return (
    <main className="page page--home">
      <h1 className="visually-hidden">DropDate — дати виходу фільмів і серіалів</h1>
      <Suspense fallback={null}>
        <SavedRedirect />
      </Suspense>
      <AppPageShell
        savedCount={saved.length}
      >
        <HomeRails>
          <Suspense fallback={null}>
            <HomeTasteSurvey place="top" />
          </Suspense>
          <HomeHero
            userId={user?.id}
            savedLoaded={isSavedLoaded}
            spotlight={spotlight}
            getListTypes={getListTypes}
            onChangeLists={handleChangeLists}
          />
          <ContinueWatching />
          <Reveal>
            <HomeCalendar isSignedIn={isSignedIn} />
          </Reveal>
          <PersonalCollection kind="released" saved={saved} getListTypes={getListTypes} onChangeLists={handleChangeLists} />
          <Suspense fallback={null}>
            <HomeTasteSurvey place="feed" />
          </Suspense>
          <Reveal>
            <TopTen
              items={sectionState.popularMovies}
            />
          </Reveal>
          <TonightPicker />

          {isSignedIn && isDailyPickEmpty ? (
            <Reveal>
              <DailyPickEmpty />
            </Reveal>
          ) : null}

          {isDailyPickUnavailable ? (
            <p className="home-collection__status" role="status">
              Фільм дня поки недоступний. Твої вподобання збережені.
              {" "}<button className="home-collection__retry" type="button" disabled={isRetryingDailyPick} onClick={() => void retryDailyPick()}>
                {isRetryingDailyPick ? "Шукаємо…" : "Спробувати ще раз"}
              </button>
            </p>
          ) : null}

          {dailyPick ? (
            <Reveal>
              <DailyPickCard
                savedLoaded={isSavedLoaded}
                pick={dailyPick}
                saved={getListTypes({
                  id: dailyPick.tmdbId,
                  mediaType: dailyPick.mediaType,
                  title: dailyPick.title,
                  year: dailyPick.year,
                  posterUrl: dailyPick.posterUrl,
                }).includes("watchlist")}
                action={dailyPickState?.action ?? "none"}
                revealed={dailyPickState?.revealed === true}
                busy={isUpdatingDailyPick}
                onReveal={() => {
                  void revealDailyPick().then((result) => {
                    if (!result.ok) {
                      pushToast(result.message, "warning");
                    }
                  });
                }}
                onToggleSave={(suggestion) => {
                  const current = getListTypes(suggestion);
                  if (!current.includes("watchlist")) {
                    handleChangeLists(suggestion, [...current, "watchlist"]);
                  }
                  void setDailyPickAction("saved").then((result) => {
                    if (!result.ok) {
                      pushToast(result.message, "warning");
                    }
                  });
                }}
                onDislike={() => {
                  void setDailyPickAction("disliked").then((result) => {
                    if (!result.ok) {
                      pushToast(result.message, "warning");
                    }
                  });
                }}
              />
            </Reveal>
          ) : null}

          <Reveal>
            <DiscoverySection
              recommendations={recommendationsWithReasons}
              novelty={novelty}
              onNovelty={setNovelty}
              onFeedback={sendFeedback}
              onExclude={exclude}
              exhausted={exhausted}
              onRestart={restart}
              error={recommendationsError}
              isLoading={isRecommendationsLoading}
              onRefresh={refreshRecommendations}
              isRefreshing={isRecommendationsRefreshing}
              fallbackItems={sectionState.popularMovies}
            />
          </Reveal>

          <PersonalCollection kind="gems" saved={saved} getListTypes={getListTypes} onChangeLists={handleChangeLists} />
          <PersonalCollection kind="country" saved={saved} getListTypes={getListTypes} onChangeLists={handleChangeLists} />
          <PersonalCollection kind="people" saved={saved} getListTypes={getListTypes} onChangeLists={handleChangeLists} />

          <Reveal>
            <UpcomingRail
              savedLoaded={isSavedLoaded}
              items={sectionState.upcoming}
              isLoading={isTrendingRefreshing}
              getListTypes={getListTypes}
              onChangeLists={handleChangeLists}
            />
          </Reveal>

          <Reveal>
            <NewReleases
              movies={sectionState.popularMovies}
              series={sectionState.popularSeries}
              isLoading={isTrendingRefreshing}
              getListTypes={getListTypes}
              onChangeLists={handleChangeLists}
            />
          </Reveal>

          <Reveal>
            <TasteChips
              getListTypes={getListTypes}
              onChangeLists={handleChangeLists}
            />
          </Reveal>
        </HomeRails>
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </AppPageShell>
    </main>
  );
}

