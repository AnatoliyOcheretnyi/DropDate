"use client";

import { useEffect, useState } from "react";
import { checkBackendOnLoad, useWakeStore } from "../state/backendWake";

export type WakeStatus = "waking" | "ready" | "idle";

/** What the overlay shows; also makes the one health check of a page load. */
export function useBackendWake() {
  const status: WakeStatus = useWakeStore((state) => state.status);
  const startedAt = useWakeStore((state) => state.startedAt);
  const [waitedMs, setWaitedMs] = useState(0);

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

  return { status, waitedMs };
}
