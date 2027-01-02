"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "../../../shared/lib/analytics";
import { fetchFrameOfTheDay } from "../api/games";
import {
  applyGuess,
  newRound,
  nextGameAt,
  utcDay,
  type FrameGuess,
  type FrameRound,
  type FrameState,
} from "../frameRules";
import {
  FRAME_KEY,
  mergeFrameState,
  readFrameState,
  writeFrameState,
} from "../store/frameStore";

const RETRY_MS = 60_000;

export type FrameStatus = "loading" | "ready" | "error" | "unavailable";

/**
 * State of the day. The server's day is the truth; the browser clock only says
 * when to ask again and whether a saved round may be shown without an answer.
 */
export function useFrameGame() {
  // Nothing from storage or the clock is read before mount.
  const [state, setState] = useState<FrameState | null>(null);
  const [status, setStatus] = useState<FrameStatus>("loading");
  const [serverDay, setServerDay] = useState<string | null>(null);
  const [checks, setChecks] = useState(0);
  const stateRef = useRef<FrameState | null>(null);
  const request = useRef(0);
  // The last answer of the server: its day and when it was asked for.
  const confirmed = useRef({ day: "", at: 0 });
  const [unconfirmed, setUnconfirmed] = useState(false);

  /**
   * A day that has ended by this clock takes no answers until the server,
   * asked after that moment, says it is still the current one.
   */
  const ended = useCallback((round: FrameRound | null) => {
    if (round?.status !== "playing") return false;
    const end = nextGameAt(round.day);
    const stillCurrent = confirmed.current.day === round.day && confirmed.current.at >= end;
    return Date.now() >= end && !stillCurrent;
  }, []);

  const commit = useCallback((next: FrameState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const load = useCallback(async () => {
    const id = ++request.current;
    const current = stateRef.current
      ? mergeFrameState(stateRef.current, readFrameState())
      : readFrameState();
    commit(current);
    // A round already on screen is refreshed silently.
    const known = current.round;
    const usable = known !== null && (known.day === utcDay(Date.now()) || known.day === serverDay);
    setStatus((previous) => (usable || previous === "ready" ? "ready" : "loading"));

    let result: Awaited<ReturnType<typeof fetchFrameOfTheDay>> | "error";
    const askedAt = Date.now();
    try {
      result = await fetchFrameOfTheDay();
    } catch {
      result = "error";
    }
    if (id !== request.current) return;
    setChecks((value) => value + 1);
    if (result === "error" || result === null) {
      // An earlier confirmation says nothing about the time of this failure.
      confirmed.current = { day: "", at: 0 };
      const failure = result === null ? "unavailable" : "error";
      setStatus((previous) => (previous === "ready" ? "ready" : failure));
      setUnconfirmed(ended(stateRef.current!.round));
      return;
    }
    const latest = mergeFrameState(stateRef.current!, readFrameState());
    // The saved round keeps its card; an older unfinished day is dropped.
    const next =
      latest.round && latest.round.day >= result.day
        ? latest
        : { ...latest, round: newRound(result.day, result.card) };
    commit(next);
    writeFrameState(next);
    setServerDay(next.round!.day);
    setStatus("ready");
    confirmed.current = { day: next.round!.day, at: askedAt };
    setUnconfirmed(ended(next.round));
  }, [commit, ended, serverDay]);

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    void loadRef.current();
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadRef.current();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === FRAME_KEY && stateRef.current) {
        const merged = mergeFrameState(stateRef.current, readFrameState());
        commit(merged);
        // Another tab may have brought the new day.
        setUnconfirmed((value) => value && ended(merged.round));
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    return () => {
      request.current += 1;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [commit, ended]);

  const day = state?.round?.day;
  useEffect(() => {
    if (!day) return;
    const left = nextGameAt(day) - Date.now();
    const timer = window.setTimeout(() => void loadRef.current(), left > 0 ? left + 1000 : RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [day, checks]);

  /**
   * Returns the state after the attempt, whether it counted, and whether it was
   * refused because the day has ended.
   */
  const guess = useCallback(
    (choice: FrameGuess) => {
      const before = mergeFrameState(stateRef.current!, readFrameState());
      if (ended(before.round)) {
        commit(before);
        void loadRef.current();
        return { state: before, counted: false, ended: true };
      }
      const after = applyGuess(before, choice);
      commit(after);
      if (after !== before) {
        writeFrameState(after);
        // A first attempt that wins is both the start and the end of the day.
        if (!before.round!.guesses.length) {
          track("daily_frame_started", { surface: "games" });
        }
        if (after.round!.status !== "playing") {
          track("daily_frame_finished", { surface: "games" });
        }
      }
      return { state: after, counted: after !== before, ended: false };
    },
    [commit, ended],
  );

  const retry = () => {
    // Cleared so that a repeated failure is announced again.
    setUnconfirmed(false);
    void load();
  };

  return { state, status, serverDay, unconfirmed, guess, retry };
}
