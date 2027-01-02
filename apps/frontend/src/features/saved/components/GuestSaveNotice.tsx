"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "../../../shared/state/auth";
import { AuthModal } from "../../../widgets/AuthModal";
import { track } from "../../../shared/lib/analytics";
import type { ReleaseInfo } from "../../../shared/lib/release";
import type { ListType, SavedRelease } from "../../../shared/types/releases";
import { titleWord } from "../../../shared/lib/titleWord";
import { createSavedRemote, fetchSavedRemote } from "../api/savedApi";
import { hydrateSavedWrites, useSavedWrites } from "../store/savedWrites";
import { useGuestReleaseDates } from "../hooks/useGuestReleaseDates";
import {
  claimGuestSaves,
  clearGuestSaves,
  dismissGuestLimit,
  GUEST_SAVES_KEY,
  GUEST_SAVES_LIMIT,
  isSameTitle,
  queueGuestSave,
  readGuestOwner,
  readGuestSaves,
  removeGuestLists,
  syncGuestSaves,
  useGuestSaves,
  VERDICT_LISTS,
  visibleGuestSaves,
  type GuestSaveItem,
} from "../store/guestSaves";
import {
  claimTasteTransfer,
  clearTastePicks,
  clearTasteTransfer,
  markTasteMoved,
  readTastePicks,
  readTasteTransfer,
  syncTastePicks,
  TASTE_PICKS_KEY,
} from "../../home/store/tastePicks";

const ASK_AFTER_MS = 24 * 60 * 60 * 1000;
const RESULT_TITLE = "Дозбережено";
/** The time of the latest save the person has already been told about. */
const HIDDEN_KEY = "dropdate:guest-notice-hidden";
const SAVED_TEXT =
  "Збережено в цьому браузері. Створи акаунт, щоб не загубити й отримувати нагадування під дзвіночком на сайті";
const LOST_TEXT = "Список зникне після перезавантаження сторінки";
let loginPrompted = false;

type Flow = {
  userId: string;
  phase: "ask" | "running" | "ended";
  failed?: boolean;
};
type Result = { userId: string; titles: Record<string, string> };

/** Lists of a title in the account; `undefined` when the answer does not say. */
function serverLists(
  saved: (SavedRelease & { listType?: ListType })[],
  item: GuestSaveItem,
): ListType[] | undefined {
  const matches = saved.filter((entry) => isSameTitle(entry, item));
  const lists: ListType[] = [];
  for (const entry of matches) {
    const own = entry.listTypes ?? (entry.listType && [entry.listType]);
    if (!own) return undefined;
    lists.push(...own);
  }
  return lists;
}

/**
 * The picks of «Обери три улюблені» join the queue as «Сподобалось», and from
 * there go into an account like any other guest save. A verdict already queued
 * stands; what does not fit stays picked until there is room. True when a pick
 * was added to the queue.
 */
function queueTastePicks() {
  let added = false;
  let stale = false;
  const moved = readTastePicks().filter((pick) => {
    const queue = readGuestSaves();
    const existing = queue.find((item) => isSameTitle(item, pick));
    if (existing?.listTypes.some((list) => VERDICT_LISTS.includes(list)))
      return true;
    // Asking for one more would tell the guest that a save of theirs was lost.
    if (!existing && queue.length >= GUEST_SAVES_LIMIT) return false;
    const result = queueGuestSave(
      {
        tmdbId: pick.tmdbId,
        mediaType: pick.mediaType,
        title: pick.title,
        status: "released",
        nextRelease: "",
        posterUrl: pick.posterUrl,
      },
      ["liked"],
      pick.at,
    );
    if (result !== "queued") return false;
    added = true;
    // Each pick by itself: a newer save must not vouch for an old one.
    stale ||= Date.now() - pick.at > ASK_AFTER_MS;
    return true;
  });
  if (moved.length) markTasteMoved(moved, stale);
  return added;
}

/** What the person does while signed in outranks what they queued as a guest. */
function observeJournal(userId: () => string | undefined) {
  return useSavedWrites.subscribe((state, previous) => {
    const before = new Set(previous.writes.map((entry) => entry.id));
    const after = new Set(state.writes.map((entry) => entry.id));
    const added = state.writes.filter((entry) => !before.has(entry.id));
    // Another account's queue: nothing done here is about it.
    const queueOwner = readGuestOwner();
    if (queueOwner && queueOwner !== userId()) return;

    for (const { userId: owner, status, operation } of added) {
      // Hydrated entries arrive as errors: they are not something done now.
      if (owner !== userId() || status !== "pending") continue;
      if (operation.kind === "remove") removeGuestLists(operation.payload);
      if (
        operation.kind === "save" &&
        VERDICT_LISTS.includes(operation.payload.listType)
      )
        removeGuestLists(
          operation.payload,
          (list) =>
            list !== operation.payload.listType && VERDICT_LISTS.includes(list),
        );
    }

    // A new id in the same change means superseded or retried, not confirmed.
    if (added.length) return;
    for (const { id, userId: owner, status, operation } of previous.writes) {
      if (after.has(id) || owner !== userId() || operation.kind !== "save")
        continue;
      // Only a pending write can be confirmed; a failed one was discarded.
      if (status !== "pending") continue;
      removeGuestLists(
        operation.payload,
        (list) => list === operation.payload.listType,
      );
    }
  });
}

export function GuestSaveNotice() {
  const { user, accessToken, isLoading } = useAuth();
  const { items, owner, limitReached, storageUnavailable, savedHere } =
    useGuestSaves();
  useGuestReleaseDates();
  // The confirmation page asks to sign in itself, and the account exists.
  const confirming = usePathname()?.startsWith("/auth/verify") ?? false;
  const writes = useSavedWrites((state) => state.writes);
  const [authMode, setAuthMode] = useState<"login" | "register" | null>(null);
  // The guest's notice stays hidden until there is another save to tell about.
  const [hiddenUpTo, setHiddenUpTo] = useState(0);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const userId = user?.id;
  const hasToken = Boolean(accessToken);
  const userRef = useRef(userId);
  userRef.current = userId;
  const startedFor = useRef<string | null>(null);
  const runningFor = useRef<string | null>(null);
  const noticeRef = useRef<HTMLElement>(null);
  const keepFocus = useRef(false);

  useEffect(() => {
    hydrateSavedWrites();
    try {
      setHiddenUpTo(Number(sessionStorage.getItem(HIDDEN_KEY)) || 0);
    } catch {
      // Without storage the notice simply comes back after a reload.
    }
    syncGuestSaves();
    syncTastePicks();
    const unsubscribe = observeJournal(() => userRef.current);
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === GUEST_SAVES_KEY) syncGuestSaves();
      if (event.key === null || event.key === TASTE_PICKS_KEY) syncTastePicks();
    };
    const onSignOut = () => {
      clearGuestSaves();
      clearTastePicks();
      setFlow(null);
      setResult(null);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("saved:clear", onSignOut);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("saved:clear", onSignOut);
    };
  }, []);

  const replay = useCallback(async (startId: string) => {
    if (runningFor.current === startId) return;
    runningFor.current = startId;
    setFlow({ userId: startId, phase: "running" });
    claimGuestSaves(startId);
    claimTasteTransfer(startId);

    const sameUser = () => userRef.current === startId;
    const queued = (item: GuestSaveItem, listType: ListType) =>
      readGuestSaves().find(
        (entry) =>
          isSameTitle(entry, item) && entry.listTypes.includes(listType),
      );
    // Another tab may have given the queue to another account meanwhile.
    const owned = () => readGuestOwner() === startId;
    const done = (item: GuestSaveItem, listType: ListType) => {
      if (owned()) removeGuestLists(item, (list) => list === listType);
    };
    let sent = 0;
    let failed = false;

    try {
      const saved = await fetchSavedRemote(startId);
      for (const item of readGuestSaves()) {
        for (const listType of item.listTypes) {
          if (!sameUser()) return;
          if (!queued(item, listType)) continue;

          if (VERDICT_LISTS.includes(listType)) {
            // Saving a verdict deletes the others, so look again right now.
            const fresh = await fetchSavedRemote(startId);
            if (!sameUser()) return;
            const lists = serverLists(fresh, item);
            if (!lists) continue;
            if (lists.some((list) => VERDICT_LISTS.includes(list))) {
              done(item, listType);
              continue;
            }
          } else if (serverLists(saved, item)?.includes(listType)) {
            done(item, listType);
            continue;
          }

          // No `await` from here to the send: these checks must still hold.
          const current = queued(item, listType);
          if (!current) continue;
          if (!owned()) return;
          // Starting this write would erase the journal's other unconfirmed one.
          const wouldErase =
            listType !== "follow" &&
            useSavedWrites
              .getState()
              .writes.some(
                ({ userId: owner, operation }) =>
                  owner === startId &&
                  operation.kind === "save" &&
                  operation.payload.listType !== "follow" &&
                  operation.payload.listType !== listType &&
                  isSameTitle(operation.payload, current),
              );
          if (wouldErase) continue;

          try {
            await createSavedRemote(
              startId,
              {
                tmdbId: current.tmdbId,
                mediaType: current.mediaType,
                title: current.title,
                nextRelease: current.nextRelease,
                status: current.status as ReleaseInfo["status"],
                posterUrl: current.posterUrl,
                backdropUrl: current.backdropUrl,
                listType,
              },
              { replay: true },
            );
          } catch {
            // Stays queued; this notice offers to replay it.
            continue;
          }
          done(current, listType);
          sent += 1;
          if (sameUser())
            setResult((previous) => ({
              userId: startId,
              titles: {
                ...(previous?.userId === startId ? previous.titles : {}),
                [`${current.mediaType}:${current.tmdbId}`]: current.title,
              },
            }));
        }
      }
    } catch {
      failed = true;
    } finally {
      if (sent > 0) track("save_replayed", { count: Math.min(sent, 50) });
      if (runningFor.current === startId) runningFor.current = null;
      if (sameUser()) setFlow({ userId: startId, phase: "ended", failed });
    }

    // Picks a full queue had no room for follow as soon as there is some.
    const holder = readGuestOwner();
    if (failed || !sameUser() || (holder && holder !== startId)) return;
    if (!queueTastePicks()) return;
    if (readTasteTransfer()?.stale) setFlow({ userId: startId, phase: "ask" });
    else await replay(startId);
  }, []);

  // Once per appearance of an account, by sign-in or boot; not on token refresh.
  useEffect(() => {
    if (!userId) {
      startedFor.current = null;
      setFlow(null);
      setResult(null);
      return;
    }
    if (!hasToken || startedFor.current === userId) return;
    startedFor.current = userId;
    queueTastePicks();
    const queue = syncGuestSaves();
    const owner = readGuestOwner();
    if (!queue.length) {
      // Nothing to send: a waiting mark must not speak for a later replay. A
      // "sent" one stays until the taste step is snoozed.
      if (readTasteTransfer()?.state === "queued") clearTasteTransfer();
      setFlow({ userId, phase: "ended" });
    } else if (
      (owner && owner !== userId) ||
      readTasteTransfer()?.stale ||
      Date.now() - Math.max(...queue.map((item) => item.at)) > ASK_AFTER_MS
    )
      setFlow({ userId, phase: "ask" });
    else void replay(userId);
  }, [userId, hasToken, replay]);

  const count = items.length;
  // What a guest may see: never the titles already on their way to an account.
  const visible = visibleGuestSaves(items, owner);
  const visibleCount = visible.length;
  const latestSave = Math.max(0, ...visible.map((item) => item.at));
  const guest = !isLoading && !user;
  const own = !isLoading && userId && flow?.userId === userId ? flow : null;
  const titles =
    !isLoading && userId && result?.userId === userId
      ? Object.entries(result.titles)
      : [];
  const journalOffersRetry = items.every((item) =>
    item.listTypes.every((listType) =>
      writes.some(
        (entry) =>
          entry.userId === userId &&
          entry.status === "error" &&
          entry.operation.payload.listType === listType &&
          isSameTitle(entry.operation.payload, item),
      ),
    ),
  );
  const foreign = Boolean(owner) && owner !== userId;
  const ask =
    count > 0 && (own?.phase === "ask" || (own?.phase === "ended" && foreign));
  const retry =
    !ask &&
    own?.phase === "ended" &&
    count > 0 &&
    (Boolean(own.failed) || !journalOffersRetry);
  const prompt =
    guest &&
    !confirming &&
    (limitReached || (visibleCount > 0 && latestSave > hiddenUpTo));
  const promptText = !visibleCount
    ? "Останній фільм чи серіал не зберегли"
    : storageUnavailable
      ? LOST_TEXT
      : SAVED_TEXT;

  const heading = prompt
    ? promptText
    : ask
      ? `Додати ${count} ${titleWord(count)} у цей акаунт?`
      : retry
        ? `Ще не дозбережено: ${count}`
        : titles.length
          ? `${RESULT_TITLE}: ${titles.length}`
          : "";

  useEffect(() => {
    // Counted as «saved»: a restored list or a refused save is not one.
    if (!prompt || !savedHere || !visibleCount || loginPrompted) return;
    loginPrompted = true;
    track("save_login_prompted");
  }, [prompt, savedHere, visibleCount]);

  // The pressed button usually disappears: keep the focus somewhere useful.
  useEffect(() => {
    if (!keepFocus.current) return;
    keepFocus.current = false;
    if (document.activeElement && document.activeElement !== document.body)
      return;
    const main = document.querySelector("main");
    main?.setAttribute("tabindex", "-1");
    (noticeRef.current ?? main)?.focus({ preventScroll: true });
  });

  const act = (action: () => void) => () => {
    keepFocus.current = true;
    action();
  };

  return (
    <>
      {/* Present before it is filled, so that screen readers announce it. */}
      <p className="visually-hidden" role="status">
        {/* The count makes a further save announce itself. */}
        {prompt && visibleCount > 0
          ? `${heading}. Фільмів і серіалів: ${visibleCount}`
          : heading}
      </p>
      {heading && (
        <aside
          ref={noticeRef}
          tabIndex={-1}
          className="saved-sync-notice"
          aria-label="Відкладені збереження"
        >
          <div className="saved-sync-notice__heading">
            <span className="saved-sync-notice__icon" aria-hidden="true">
              {prompt || ask ? "↑" : retry ? "!" : "✓"}
            </span>
            <div>
              <strong>{heading}</strong>
              {prompt && storageUnavailable && visibleCount > 0 && (
                <p>
                  Браузер не дозволяє нічого запамʼятати. Створи акаунт, щоб не
                  загубити й отримувати нагадування під дзвіночком на сайті.
                </p>
              )}
              {prompt && limitReached && (
                <p role="alert">
                  Останнє збереження не запамʼятали: без входу можна не більше{" "}
                  {GUEST_SAVES_LIMIT}.
                </p>
              )}
              {ask && <p>Їх відклали в цьому браузері без входу.</p>}
              {retry && <p>Вони поки лишилися в цьому браузері.</p>}
            </div>
          </div>
          {(ask || retry) && (!foreign || visibleCount > 0) && (
            <ul
              className="saved-sync-notice__titles"
              tabIndex={0}
              aria-label="Фільми й серіали"
            >
              {/* Another account's titles are counted, not named. */}
              {(foreign ? visibleGuestSaves(items, owner) : items).map((item) => (
                <li key={`${item.mediaType}:${item.tmdbId}`}>{item.title}</li>
              ))}
            </ul>
          )}
          {titles.length > 0 && (
            <>
              {heading !== `${RESULT_TITLE}: ${titles.length}` && (
                <p>
                  {RESULT_TITLE}: {titles.length}
                </p>
              )}
              <ul
              className="saved-sync-notice__titles"
              tabIndex={0}
              aria-label="Фільми й серіали"
            >
                {titles.map(([key, title]) => (
                  <li key={key}>{title}</li>
                ))}
              </ul>
            </>
          )}
          <div className="saved-sync-notice__actions">
            {prompt && (
              <>
                <button type="button" onClick={() => setAuthMode("register")}>
                  Створити акаунт
                </button>
                <button type="button" onClick={() => setAuthMode("login")}>
                  Увійти
                </button>
                <button
                  type="button"
                  onClick={act(() => {
                    setHiddenUpTo(latestSave);
                    try {
                      sessionStorage.setItem(HIDDEN_KEY, String(latestSave));
                    } catch {
                      // Hidden until a reload.
                    }
                    dismissGuestLimit();
                  })}
                >
                  Зрозуміло
                </button>
              </>
            )}
            {(ask || retry) && (
              <button
                type="button"
                onClick={act(() => void replay(userId!))}
              >
                {ask ? "Додати" : "Повторити дозбереження"}
              </button>
            )}
            {(ask || retry) && (
              <button
                type="button"
                onClick={act(() => {
                  clearGuestSaves();
                  clearTastePicks();
                })}
              >
                Прибрати
              </button>
            )}
            {titles.length > 0 && (
              <button type="button" onClick={act(() => setResult(null))}>
                Закрити
              </button>
            )}
          </div>
        </aside>
      )}
      {/* Mounted per opening, so that it starts on the chosen form. */}
      {authMode && (
        <AuthModal
          isOpen
          initialMode={authMode}
          onClose={() => setAuthMode(null)}
        />
      )}
    </>
  );
}
