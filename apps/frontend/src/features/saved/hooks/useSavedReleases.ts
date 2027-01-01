"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReleaseInfo, Suggestion } from "../../../shared/lib/release";
import { copy } from "../../../shared/lib/strings";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { useAuth } from "../../../shared/state/auth";
import { writeOfflineList } from "../../../shared/lib/offlineList";
import { track } from "../../../shared/lib/analytics";
import { currentSurface } from "../../../shared/lib/analyticsSurface";
import {
  bulkRefreshSaved,
  fetchSavedRemote,
  patchSavedStatsRemote,
  removeSavedRemote,
  createSavedRemote,
  type BulkRefreshResult,
} from "../api/savedApi";
import { useSavedStore, useSavedStoreSnapshot } from "../store/savedStore";
import {
  getSavedListTypes,
  isExclusiveList,
  keepNewestChoice,
  normalizeListTypes,
  normalizeSavedRelease,
} from "../utils/savedState";
import {
  getSuggestionId,
  savedIdentifier,
  type ListType,
  type SavedRelease,
} from "../../../shared/types/releases";
import {
  hasPendingSavedWrites,
  useSavedWrites,
  abandonSavedMoves,
} from "../store/savedWrites";
import {
  guestListsOf,
  setGuestLists,
  syncGuestSaves,
  useGuestSaves,
  visibleGuestSaves,
  type GuestSaveItem,
} from "../store/guestSaves";
import {
  GUEST_DATES_BATCH,
  guestDateId,
  lookUpGuestDates,
} from "../store/guestDates";

/** "queued" and "full": nothing was saved, so do not tell the person it was. */
type SaveOutcome = "ok" | "queued" | "full" | "loading";

// «Підписка» is the only list that sends notifications. No title, id or date.
function countReminder(isGuest: boolean, mediaType: Suggestion["mediaType"]) {
  track("premiere_reminder_set", { ...currentSurface(isGuest), mediaType });
}

// A guest's choice goes to the queue, which is also what they see.
function saveForGuest(
  key: { tmdbId?: number; mediaType?: Suggestion["mediaType"] },
  release: ReleaseInfo | null | undefined,
  choose: (current: ListType[]) => ListType[],
  isGuest: boolean,
): SaveOutcome {
  const { tmdbId, mediaType } = key;
  if (!tmdbId || !mediaType) return "queued";
  const previous = guestListsOf({ tmdbId, mediaType });
  // The latest click wins, not the higher priority.
  const lists = keepNewestChoice(previous, choose(previous));
  const outcome = setGuestLists(
    { tmdbId, mediaType },
    lists,
    release
      ? {
          tmdbId,
          mediaType,
          title: release.title,
          status: release.status ?? "",
          nextRelease: release.nextRelease ?? "",
          posterUrl: release.posterUrl,
          backdropUrl: release.backdropUrl,
        }
      : undefined,
  );
  // Read back: a refused write answers "queued" too.
  const added = guestListsOf({ tmdbId, mediaType }).filter(
    (list) => !previous.includes(list),
  );
  if (added.length) useGuestSaves.setState({ savedHere: true });
  if (added.includes("follow")) countReminder(isGuest, mediaType);
  return outcome;
}

const STATUSES: SavedRelease["status"][] = ["upcoming", "released", "ended"];

/** A queued title in the shape of a library entry. */
function fromGuestSave(item: GuestSaveItem): SavedRelease {
  const status = item.status as SavedRelease["status"];
  return {
    id: guestDateId(item),
    title: item.title,
    type: item.mediaType === "movie" ? "movie" : "series",
    tmdbId: item.tmdbId,
    mediaType: item.mediaType,
    nextRelease: item.nextRelease,
    source: "tmdb",
    status: STATUSES.includes(status) ? status : "released",
    posterUrl: item.posterUrl,
    backdropUrl: item.backdropUrl,
    createdAt: new Date(item.at).toISOString(),
    listTypes: item.listTypes,
  };
}

async function refreshGuestDates() {
  const { items, owner } = useGuestSaves.getState();
  const all = visibleGuestSaves(items, owner);
  const results: BulkRefreshResult[] = [];
  let answered = 0;
  for (let start = 0; start < all.length; start += GUEST_DATES_BATCH) {
    const batch = all.slice(start, start + GUEST_DATES_BATCH);
    try {
      results.push(...(await lookUpGuestDates(batch)));
      answered += 1;
    } catch {
      results.push(
        ...batch.map((item) => ({
          clientId: guestDateId(item),
          error: copy.errors.refreshFailed,
        })),
      );
    }
  }
  if (all.length && !answered) throw new Error(copy.errors.refreshFailed);
  return { results };
}

function useSavedSyncEvents() {
  const { clear } = useSavedStoreSnapshot();

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const onClear = () => clear();
    window.addEventListener("saved:clear", onClear);
    return () => {
      window.removeEventListener("saved:clear", onClear);
    };
  }, [clear]);
}

export function useSavedReleases() {
  useSavedSyncEvents();

  const queryClient = useQueryClient();
  const { user, accessToken, isLoading: isAuthLoading } = useAuth();
  const {
    saved: accountSaved,
    isReady: isAccountReady,
    isRefreshing,
    setSaved,
    updateSaved,
    setRefreshing,
  } = useSavedStoreSnapshot();

  const isAuthed = Boolean(user && accessToken);
  // Only once the session is restored is it known that there is no account.
  const isGuest = !user && !isAuthLoading;
  const guestItems = useGuestSaves((state) => state.items);
  const guestOwner = useGuestSaves((state) => state.owner);
  const isQueueRead = useGuestSaves((state) => state.isRead);
  useEffect(() => {
    if (isGuest) syncGuestSaves();
  }, [isGuest]);
  const guestSaved = useMemo(
    () => visibleGuestSaves(guestItems, guestOwner).map(fromGuestSave),
    [guestItems, guestOwner],
  );
  const saved = isGuest ? guestSaved : accountSaved;
  // Without an account nothing is ready until the session is restored.
  const isReady = user ? isAccountReady : isGuest && isQueueRead;
  const pendingWrites = useSavedWrites((state) =>
    state.writes.some(
      (entry) => entry.userId === user?.id && entry.status === "pending",
    ),
  );

  const savedRemoteQuery = useQuery({
    queryKey: webQueryKeys.saved(user?.id ?? "guest"),
    enabled: isAuthed,
    queryFn: async ({ signal }) => {
      const remote = await fetchSavedRemote(user!.id, signal);
      return remote.map((item) => normalizeSavedRelease(item));
    },
    staleTime: 1000 * 60,
    refetchOnWindowFocus: "always",
  });

  // Remote is the single source of truth. Whenever the server list changes we
  // replace the in-memory store outright so deletions/updates propagate. The
  // ref guards against re-applying the same remote payload (e.g. after
  // `refreshAll` has already merged the fresh list with refreshed dates).
  const lastRemoteRef = useRef<SavedRelease[] | null>(null);

  // Guards against a slow/in-flight GET (e.g. the very first `saved` fetch
  // after login) resolving *after* the user has already made a local change
  // and clobbering it with the pre-change snapshot. A GET is only applied if
  // it resolved at or after our last optimistic write.
  const lastLocalMutationAtRef = useRef(0);

  useEffect(() => {
    if (!isAuthed) {
      lastRemoteRef.current = null;
      setSaved([]);
      return;
    }
    if (pendingWrites) return;
    const remoteItems = savedRemoteQuery.data;
    if (remoteItems && remoteItems !== lastRemoteRef.current) {
      lastRemoteRef.current = remoteItems;
      if (savedRemoteQuery.dataUpdatedAt >= lastLocalMutationAtRef.current) {
        setSaved(remoteItems);
      }
    }
  }, [
    isAuthed,
    pendingWrites,
    savedRemoteQuery.data,
    savedRemoteQuery.dataUpdatedAt,
    setSaved,
  ]);

  // From this account's own cache, not the shared store, which empties on the
  // way out and would record an empty list.
  useEffect(() => {
    if (user?.id && savedRemoteQuery.data) {
      writeOfflineList(user.id, savedRemoteQuery.data);
    }
    // A new token too: another tab's ended session may have taken the list away.
  }, [user?.id, accessToken, savedRemoteQuery.data]);

  const savedById = useMemo(() => {
    const index = new Map<string, SavedRelease>();
    saved.forEach((item) => {
      index.set(item.id, item);
    });
    return index;
  }, [saved]);

  // The server list has loaded once and reached the store. Stays true during
  // background refetches and after a failed one: the loaded list is kept.
  const isRemoteReady =
    savedRemoteQuery.data !== undefined &&
    (accountSaved.length > 0 || savedRemoteQuery.data.length === 0);
  // Until the session is restored and the list is here, a click cannot tell
  // which list the title is leaving, so nothing is written.
  const isSavedLoaded = isAuthed
    ? isRemoteReady
    : !isAuthLoading && (Boolean(user) || isQueueRead);

  // The account's list never arrived. Stays true while a retry is on its way.
  const savedError =
    isAuthed &&
    savedRemoteQuery.data === undefined &&
    savedRemoteQuery.errorUpdateCount > 0;

  const addRemoteMutation = useMutation({
    mutationFn: ({
      alsoRemove,
      keep,
      ...payload
    }: Parameters<typeof createSavedRemote>[1] & {
      alsoRemove?: ListType[];
      keep?: ListType[];
    }) => createSavedRemote(user!.id, payload, { alsoRemove, keep }),
  });

  const removeRemoteMutation = useMutation({
    mutationFn: (
      payload: Parameters<typeof removeSavedRemote>[1] & { title: string },
    ) => removeSavedRemote(user!.id, payload, payload.title),
  });

  const statsRemoteMutation = useMutation({
    mutationFn: (
      payload: Parameters<typeof patchSavedStatsRemote>[1] & { title: string },
    ) => patchSavedStatsRemote(user!.id, payload, payload.title),
  });

  const persist = useCallback(
    (updater: (items: SavedRelease[]) => SavedRelease[]) => {
      lastLocalMutationAtRef.current = Date.now();
      if (user?.id) {
        void queryClient.cancelQueries({
          queryKey: webQueryKeys.saved(user.id),
        });
      }
      updateSaved((items) => {
        const next = updater(items);
        if (user?.id) {
          queryClient.setQueryData<SavedRelease[]>(
            webQueryKeys.saved(user.id),
            (loaded) => loaded && next,
          );
          lastRemoteRef.current = next;
        }
        return next;
      });
    },
    [queryClient, updateSaved, user?.id],
  );

  const addRelease = useCallback(
    (
      release: ReleaseInfo,
      meta?: { tmdbId?: number; mediaType?: Suggestion["mediaType"] },
      listTypes: ListType[] = ["follow"],
    ): SaveOutcome => {
      if (!isSavedLoaded) return "loading";
      if (!isAuthed) {
        return saveForGuest(
          meta ?? {},
          release,
          (current) => Array.from(new Set([...current, ...listTypes])),
          !user,
        );
      }

      const id = savedIdentifier({
        title: release.title,
        type: release.type,
        tmdbId: meta?.tmdbId,
        mediaType: meta?.mediaType,
      });
      const nextListTypes = normalizeListTypes(listTypes);

      // Read now: an "undo" may call this long after the render it came from.
      const existing = useSavedStore
        .getState()
        .saved.find((item) => item.id === id);
      const previous = existing ? normalizeListTypes(existing.listTypes) : [];
      const combined = normalizeListTypes(
        keepNewestChoice(
          previous,
          Array.from(new Set([...previous, ...nextListTypes])),
        ),
      );

      persist((prev) => {
        if (prev.some((item) => item.id === id)) {
          return prev.map((item) =>
            item.id === id ? { ...item, ...meta, listTypes: combined } : item,
          );
        }
        return [...prev, { ...release, id, ...meta, listTypes: combined }];
      });

      if (meta?.tmdbId && meta?.mediaType) {
        const keep = combined.filter(isExclusiveList);
        const abandoned =
          user && nextListTypes.some(isExclusiveList)
            ? abandonSavedMoves(
                user.id,
                { tmdbId: meta.tmdbId, mediaType: meta.mediaType },
                [...keep, "follow"],
              )
            : [];
        const left = [
          ...previous.filter((entry) => !combined.includes(entry)),
          ...abandoned,
        ];
        if (combined.includes("follow") && !previous.includes("follow")) {
          countReminder(false, meta.mediaType);
        }
        nextListTypes.forEach((listType) => {
          addRemoteMutation.mutate({
            tmdbId: meta.tmdbId!,
            mediaType: meta.mediaType!,
            title: release.title,
            nextRelease: release.nextRelease,
            status: release.status,
            posterUrl: release.posterUrl,
            backdropUrl: release.backdropUrl,
            listType,
            alsoRemove: isExclusiveList(listType) ? left : undefined,
            keep,
          });
        });
      }
      return "ok";
    },
    [addRemoteMutation, isAuthed, isSavedLoaded, persist, user],
  );

  const removeRelease = useCallback(
    (id: string) => {
      const target = saved.find((item) => item.id === id);
      if (!user) {
        if (target) saveForGuest(target, null, () => [], true);
        return;
      }
      persist((prev) => prev.filter((item) => item.id !== id));

      if (isAuthed && target?.tmdbId && target.mediaType) {
        const abandoned = user
          ? abandonSavedMoves(
              user.id,
              { tmdbId: target.tmdbId, mediaType: target.mediaType },
              [],
            )
          : [];
        const listTypes = target.listTypes?.length
          ? Array.from(new Set([...target.listTypes, ...abandoned]))
          : [];
        if (listTypes.length > 0) {
          listTypes.forEach((listType) => {
            removeRemoteMutation.mutate({
              title: target.title,
              tmdbId: target.tmdbId!,
              mediaType: target.mediaType!,
              listType,
            });
          });
          return;
        }
        removeRemoteMutation.mutate({
          title: target.title,
          tmdbId: target.tmdbId,
          mediaType: target.mediaType,
        });
      }
    },
    [isAuthed, persist, removeRemoteMutation, saved, user],
  );

  const isReleaseSaved = useCallback(
    (
      release: ReleaseInfo | null,
      meta?: { tmdbId?: number; mediaType?: Suggestion["mediaType"] },
    ) => {
      if (!release) {
        return false;
      }
      const id = savedIdentifier({
        title: release.title,
        type: release.type,
        tmdbId: meta?.tmdbId,
        mediaType: meta?.mediaType,
      });
      return savedById.has(id);
    },
    [savedById],
  );

  const isSuggestionSaved = useCallback(
    (suggestion: Suggestion) => {
      const match = savedById.get(getSuggestionId(suggestion));
      return Boolean(match && normalizeListTypes(match.listTypes).length > 0);
    },
    [savedById],
  );

  const getListTypes = useCallback(
    (suggestion: Suggestion) => getSavedListTypes(savedById, suggestion),
    [savedById],
  );

  const getSavedItem = useCallback(
    (suggestion: Suggestion) => savedById.get(getSuggestionId(suggestion)),
    [savedById],
  );

  const updateListStats = useCallback(
    (
      suggestion: Suggestion,
      listType: ListType,
      stats: {
        userRating?: number;
        watchCount?: number;
        lastWatchedAt?: string;
      },
    ) => {
      // A rating and a watch count belong to an account.
      if (!user) return;
      const id = getSuggestionId(suggestion);
      persist((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                userRating:
                  typeof stats.userRating === "number"
                    ? stats.userRating
                    : item.userRating,
                watchCount:
                  typeof stats.watchCount === "number"
                    ? stats.watchCount
                    : item.watchCount,
                lastWatchedAt: stats.lastWatchedAt || item.lastWatchedAt,
              }
            : item,
        ),
      );

      if (isAuthed && suggestion.id && suggestion.mediaType) {
        statsRemoteMutation.mutate({
          title: suggestion.title,
          tmdbId: suggestion.id,
          mediaType: suggestion.mediaType,
          listType,
          userRating: stats.userRating,
          watchCount: stats.watchCount,
          lastWatchedAt: stats.lastWatchedAt,
        });
      }
    },
    [isAuthed, persist, statsRemoteMutation, user],
  );

  const setSuggestionLists = useCallback(
    (
      suggestion: Suggestion,
      listTypes: ListType[],
      release?: ReleaseInfo | null,
    ): SaveOutcome => {
      if (!isSavedLoaded) return "loading";
      if (!isAuthed) {
        return saveForGuest(
          { tmdbId: suggestion.id, mediaType: suggestion.mediaType },
          release,
          () => listTypes,
          !user,
        );
      }

      const id = getSuggestionId(suggestion);
      // Read now: an "undo" may call this long after the render it came from.
      const existing = useSavedStore
        .getState()
        .saved.find((item) => item.id === id);
      const previous = existing ? normalizeListTypes(existing.listTypes) : [];
      const normalized = normalizeListTypes(
        keepNewestChoice(previous, listTypes),
      );

      persist((prev) => {
        const current = prev.find((item) => item.id === id);
        if (normalized.length === 0) {
          return prev.filter((item) => item.id !== id);
        }
        if (current) {
          // A later date sent with a new list replaces the one shown so far.
          const dated =
            release?.nextRelease &&
            release.nextRelease > (current.nextRelease ?? "") &&
            normalized.some((entry) => !previous.includes(entry))
              ? { nextRelease: release.nextRelease, status: release.status }
              : {};
          return prev.map((item) =>
            item.id === id ? { ...item, ...dated, listTypes: normalized } : item,
          );
        }
        if (!release) {
          return prev;
        }
        return [
          ...prev,
          {
            ...release,
            id,
            tmdbId: suggestion.id,
            mediaType: suggestion.mediaType,
            listTypes: normalized,
          },
        ];
      });

      if (!suggestion.id || !suggestion.mediaType) {
        return "ok";
      }

      const payloadRelease =
        release ||
        (existing
          ? {
              title: existing.title,
              type: existing.type,
              nextRelease: existing.nextRelease,
              source: existing.source,
              posterUrl: existing.posterUrl,
              backdropUrl: existing.backdropUrl,
              status: existing.status,
            }
          : null);

      const toAdd = normalized.filter((entry) => !previous.includes(entry));
      const toRemove = previous.filter((entry) => !normalized.includes(entry));

      // The title is to be in these lists and no others, whatever an unfinished
      // earlier move was about to do.
      const keep = normalized.filter(isExclusiveList);
      const abandoned =
        user && [...toAdd, ...toRemove].some(isExclusiveList)
          ? abandonSavedMoves(
              user.id,
              { tmdbId: suggestion.id, mediaType: suggestion.mediaType },
              [...keep, "follow"],
            )
          : [];
      const leaving = Array.from(new Set([...toRemove, ...abandoned]));

      // Leaving the watchlist or a verdict for another one is a single write:
      // the removal is sent only after the add is confirmed.
      const carrier = payloadRelease ? toAdd.find(isExclusiveList) : undefined;
      const moved = carrier ? leaving.filter(isExclusiveList) : [];

      if (payloadRelease) {
        if (toAdd.includes("follow")) countReminder(false, suggestion.mediaType);
        toAdd.forEach((listType) => {
          addRemoteMutation.mutate({
            tmdbId: suggestion.id,
            mediaType: suggestion.mediaType,
            title: payloadRelease.title,
            nextRelease: payloadRelease.nextRelease,
            status: payloadRelease.status,
            posterUrl: payloadRelease.posterUrl,
            backdropUrl: payloadRelease.backdropUrl,
            listType,
            alsoRemove: listType === carrier ? moved : undefined,
            keep,
          });
        });
      }

      leaving
        .filter((entry) => !moved.includes(entry))
        .forEach((listType) => {
          removeRemoteMutation.mutate({
            title: suggestion.title,
            tmdbId: suggestion.id,
            mediaType: suggestion.mediaType,
            listType,
          });
        });
      return "ok";
    },
    [
      addRemoteMutation,
      isAuthed,
      isSavedLoaded,
      persist,
      removeRemoteMutation,
      user,
    ],
  );

  const toggleListType = useCallback(
    (
      suggestion: Suggestion,
      listType: ListType,
      release?: ReleaseInfo | null,
    ) => {
      const current = getSavedListTypes(savedById, suggestion);
      const next = current.includes(listType)
        ? current.filter((entry) => entry !== listType)
        : [...current, listType];
      return setSuggestionLists(suggestion, next, release);
    },
    [savedById, setSuggestionLists],
  );

  const refreshAll = useCallback(async () => {
    if (user?.id && hasPendingSavedWrites(user.id)) {
      throw new Error(
        "Дочекайся завершення збереження перед оновленням списку.",
      );
    }
    setRefreshing(true);
    try {
      if (!user) return await refreshGuestDates();
      // Pull the latest server state first so deletions/edits made elsewhere
      // drop out of the list, then refresh release dates on the fresh set.
      let base = saved;
      if (isAuthed) {
        const refreshed = await savedRemoteQuery.refetch();
        if (refreshed.data) {
          base = refreshed.data;
          lastRemoteRef.current = refreshed.data;
        }
      }

      if (base.length === 0) {
        setSaved(base);
        return { results: [] as BulkRefreshResult[] };
      }

      const results = await bulkRefreshSaved(base);
      const updates = new Map<string, ReleaseInfo>();
      results.forEach((entry) => {
        if (entry.clientId && entry.info) {
          updates.set(entry.clientId, entry.info);
        }
      });

      const next =
        updates.size > 0
          ? base.map((item) => {
              const nextInfo = updates.get(item.id);
              return nextInfo
                ? {
                    ...nextInfo,
                    id: item.id,
                    tmdbId: item.tmdbId,
                    mediaType: item.mediaType,
                    listTypes: item.listTypes,
                    userRating: item.userRating,
                    watchCount: item.watchCount,
                    lastWatchedAt: item.lastWatchedAt,
                  }
                : item;
            })
          : base;
      setSaved(next);

      return { results };
    } catch (error) {
      throw error instanceof Error
        ? error
        : new Error(copy.errors.refreshFailed);
    } finally {
      setRefreshing(false);
    }
  }, [isAuthed, saved, savedRemoteQuery, setRefreshing, setSaved, user]);
  return {
    saved,
    savedCount: saved.length,
    isReady,
    isRemoteReady,
    isSavedLoaded,
    savedError,
    isSavedRetrying: savedError && savedRemoteQuery.isFetching,
    retrySaved: savedRemoteQuery.refetch,
    addRelease,
    removeRelease,
    isReleaseSaved,
    isSuggestionSaved,
    getListTypes,
    getSavedItem,
    setSuggestionLists,
    toggleListType,
    updateListStats,
    refreshAll,
    isRefreshing,
  };
}
