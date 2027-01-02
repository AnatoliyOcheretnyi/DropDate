"use client";

import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { useAuth } from "../../../shared/state/auth";
import type { Suggestion } from "../../../shared/lib/release";
import { getSuggestionId, type ListType, type SavedRelease } from "../../../shared/types/releases";
import { AuthModal } from "../../../widgets/AuthModal";
import { useGuestSaves } from "../store/guestSaves";
import { useSavedStore } from "../store/savedStore";
import { normalizeListTypes } from "../utils/savedState";
import "./reminder.css";

type Notice = { message: string; failed: boolean; openLists: () => void };

// The server only adds a notification on the site, on the day of the release or
// after it. It sends no letter, and nothing at all without an account.
const ON = "Нагадаємо: коли вийде, з’явиться під дзвіночком на сайті.";
const OFF = "Нагадування вимкнено.";
const GUEST_ACCOUNT = "З акаунтом нагадування з’явиться під дзвіночком на сайті.";

export function useReminder(userId?: string) {
  const client = useContext(QueryClientContext);
  const pending = useRef(new Map<string, { reverse: boolean; openLists: () => void }>());
  const opener = useRef<HTMLElement | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [register, setRegister] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!notice || paused) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice, paused]);

  function toggle(
    item: Suggestion,
    lists: ListType[],
    save: (next: ListType[]) => unknown,
    openLists: () => void,
  ) {
    const removing = lists.includes("follow");
    const next: ListType[] = removing
      ? lists.filter((list) => list !== "follow")
      : [...lists, "follow"];
    const failed = (message = "Не вдалося змінити нагадування. Спробуй ще раз.") => setNotice({
      message,
      failed: true,
      openLists,
    });

    const id = getSuggestionId(item);
    if (!item.id) return;
    const inFlight = pending.current.get(id);
    if (inFlight) {
      // Coalesce repeat presses while keeping writes for this title in order.
      inFlight.reverse = !inFlight.reverse;
      setNotice({
        message: inFlight.reverse
          ? "Змінимо нагадування після відповіді сервера."
          : "Чекаємо на відповідь сервера.",
        failed: false,
        openLists: inFlight.openLists,
      });
      return;
    }
    setPaused(false);
    opener.current = document.activeElement as HTMLElement | null;
    const before = useSavedStore.getState().saved.find((entry) => entry.id === id);
    const cache = userId ? client?.getMutationCache() : undefined;
    const previous = new Set(cache?.getAll());
    const result = save(next);
    if (result === "full") {
      failed("Список заповнено. Звільни місце й спробуй ще раз.");
      return;
    }
    if (result === "loading") {
      failed();
      return;
    }
    setNotice({
      message: userId ? (removing ? OFF : ON) : removing ? "Прибрано з «Підписки»." : "",
      failed: false,
      openLists,
    });
    if (!userId || !cache || !client) return;

    // mutate() registers the mutation synchronously, before the request starts.
    // Track only the follow write started by this press, including a removal
    // whose calendar row has disappeared.
    const mutation = cache.getAll().find((entry) => {
      if (previous.has(entry)) return false;
      const payload = entry.state.variables as {
        tmdbId?: number;
        mediaType?: string;
        listType?: string;
      } | undefined;
      return payload?.tmdbId === item.id &&
        payload.mediaType === item.mediaType && payload.listType === "follow";
    });
    if (!mutation) return;
    const active = pending.current;
    const write = { reverse: false, openLists };
    active.set(id, write);
    const unsubscribe = cache.subscribe((event) => {
      if (event.mutation !== mutation || mutation.state.status === "pending") return;
      unsubscribe();
      active.delete(id);
      const key = webQueryKeys.saved(userId);
      // Sign-out clears the account cache. A late result belongs to that
      // previous session and must never restore its title into a new one.
      if (!client.getQueryData(key)) return;
      if (mutation.state.status !== "error") {
        if (write.reverse) {
          const saved = useSavedStore.getState().saved.find((entry) => entry.id === id);
          toggle(item, saved ? normalizeListTypes(saved.listTypes) : [], save, openLists);
        } else {
          setNotice((current) => current?.openLists === openLists
            ? { ...current, message: removing ? OFF : ON }
            : current);
        }
        return;
      }
      const rollback = (saved: SavedRelease[]) => {
        const current = saved.find((entry) => entry.id === id);
        if (!current) return before && removing ? [...saved, before] : saved;
        // Restore the date too, unless another list has changed meanwhile.
        const currentLists = normalizeListTypes(current.listTypes);
        if (before && next.length === currentLists.length &&
            next.every((list) => currentLists.includes(list))) {
          return saved.map((entry) => entry === current ? before : entry);
        }
        const other = currentLists.filter((list) => list !== "follow");
        if (!removing && !other.length) return saved.filter((entry) => entry !== current);
        const listTypes: ListType[] = removing ? [...other, "follow"] : other;
        return saved.map((entry) => entry === current ? { ...entry, listTypes } : entry);
      };
      useSavedStore.getState().updateSaved(rollback);
      client.setQueryData<SavedRelease[]>(key, (saved) =>
        saved && rollback(saved),
      );
      failed();
    });
  }

  // Read at render: the browser may have refused the write of this very press.
  const guestText = (removed: boolean) => {
    const here = useGuestSaves.getState().storageUnavailable
      ? "Зміни лише в цій вкладці."
      : "Збережено в цьому браузері.";
    if (!removed) return `${here} ${GUEST_ACCOUNT}`;
    return useGuestSaves.getState().storageUnavailable ? here : "";
  };

  const noticeView = notice && typeof document !== "undefined" && createPortal(
    <aside
      className="reminder-feedback"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={(event) => setPaused(event.currentTarget.contains(document.activeElement))}
      onFocus={() => setPaused(true)}
      onBlur={(event) => setPaused(event.currentTarget.matches(":hover"))}
    >
      <p role={notice.failed ? "alert" : "status"}>
        {notice.message} {!userId && !notice.failed && guestText(Boolean(notice.message))}
      </p>
      <button type="button" onClick={() => {
        setNotice(null);
        opener.current?.focus({ preventScroll: true });
        notice.openLists();
      }}>Інший список</button>
      {!userId && (
        <button type="button" onClick={() => {
          setNotice(null);
          setRegister(true);
        }}>Створити акаунт</button>
      )}
      <button type="button" onClick={() => {
        setNotice(null);
        opener.current?.focus({ preventScroll: true });
      }}>Закрити</button>
    </aside>,
    document.body,
  );

  return {
    toggle,
    feedback: register ? (
      <AuthModal
        isOpen
        initialMode="register"
        onClose={() => {
          setRegister(false);
          opener.current?.focus({ preventScroll: true });
        }}
      />
    ) : noticeView,
  };
}

type ButtonProps = {
  lists: ListType[];
  title?: string;
  ready: boolean;
  className: string;
  onClick: () => void;
};

export function ReminderAction({ lists, title, ready, className, onClick }: ButtonProps) {
  const { user } = useAuth();
  const active = lists.includes("follow");
  // Without an account nobody will be reminded: the date is only kept.
  const label = !active ? "Нагадати" : user ? "Нагадаємо" : "Збережено";
  return (
    <button
      type="button"
      className={className + (active ? " is-saved" : "")}
      aria-label={title ? label + ": " + title : label}
      aria-pressed={active}
      disabled={!ready}
      data-saved-wait={!ready || undefined}
      onClick={(event) => {
        // The second click in a pointer double-click belongs to the first
        // gesture. A keyboard activation has detail zero.
        if (event.detail > 1) return;
        onClick();
      }}
    >
      {active && <span aria-hidden="true">✓ </span>}
      <span>{label}</span>
    </button>
  );
}
