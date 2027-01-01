"use client";

import { useEffect, useState } from "react";
import { checkBackendOnLoad, useWakeStore } from "../state/backendWake";

export type WakeStatus = "waking" | "ready" | "idle";

/** What the overlay shows; also makes the one health check of a page load. */
export function useBackendWake(held = false) {
  const status: WakeStatus = useWakeStore((state) => state.status);
  const startedAt = useWakeStore((state) => state.startedAt);
  const ended = useWakeStore((state) => state.ended);
  const contact = useWakeStore((state) => state.lastContact);
  const quiet = useWakeStore((state) => state.quiet);
  const [released, dismiss] = useState(false);
  const [offline, setOffline] = useState(false);
  const [previous, remember] = useState<number | null>(null);
  const [waitedMs, setWaitedMs] = useState(0);
  // The check after a reconnect: nothing is known until it answers.
  const [checking, check] = useState(false);
  const recovered = ended === "offline" && contact !== null && previous !== null && contact > previous;

  useEffect(() => {
    checkBackendOnLoad();
  }, []);

  useEffect(() => {
    if (status !== "waking" || startedAt === null) return;
    const tick = () => setWaitedMs(Date.now() - startedAt);
    tick();
    const clock = window.setInterval(tick, 250);
    return () => window.clearInterval(clock);
  }, [status, startedAt]);

  useEffect(() => {
    if (status !== "ready") dismiss(false);
    if (status === "waking") remember(null);
  }, [status]);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    const reconnect = () => {
      update();
      if (held && ended === "offline" && !recovered) {
        remember(contact ?? 0);
        check(true);
        void checkBackendOnLoad().finally(() => check(false));
      }
    };
    update();
    window.addEventListener("offline", update);
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("offline", update);
      window.removeEventListener("online", reconnect);
    };
  }, [held, ended, contact, recovered]);

  const awake = status === "ready" || (held && (ended === "awake" || recovered));
  const failed = held && !awake && (ended === "limit" || (ended === "offline" && !offline && !checking));
  // The wait is over without an answer and only the take keeps the dialog open.
  const stranded = held && !awake && ended === "offline";
  const isOpen =
    held ||
    (!quiet && (status === "waking" || (status === "ready" && !released)));
  return { status, waitedMs, awake, failed, stranded, offline, isOpen, release: () => dismiss(true) };
}
