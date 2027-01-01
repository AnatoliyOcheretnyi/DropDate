"use client";

import { create } from "zustand";
import { webQueryClient } from "../api/queryClient";

/**
 * One coordinator for every browser request to /api/*: it notices a sleeping
 * backend, holds requests while it wakes and decides which may be sent again.
 */

export type WakePolicy = "repeat" | "once";

type WakeState = {
  ended: EpisodeEnd | null;
  status: "idle" | "waking" | "ready";
  startedAt: number | null;
  /** Last response that proved the backend is up. */
  lastContact: number | null;
  /** The screen answers for the wait itself, so no overlay covers it. */
  quiet: boolean;
};

export const useWakeStore = create<WakeState>(() => ({
  status: "idle",
  startedAt: null,
  ended: null,
  lastContact: null,
  quiet: false,
}));

// A slow answer is normal for this long, so the overlay never flashes before it.
const GRACE_MS = 1200;
const PROBE_TIMEOUT_MS = 2000;
// A waking server may answer health slowly; polls wait longer than the probe.
const POLL_TIMEOUT_MS = 10_000;
const RECHECK_MS = 500;
// How long "Готово!" stays up before the overlay releases the page.
const READY_MS = 900;
const BACKOFF_START_MS = 900;
const BACKOFF_STEP_MS = 700;
const BACKOFF_MAX_MS = 5000;
// Render sleeps after 15 quiet minutes; past this a write checks first.
const STALE_CONTACT_MS = 10 * 60_000;
const WAKE_LIMIT_MS = 180_000;
const QUIET_MS = 60_000;

export const WAKE_LIMIT_MESSAGE =
  "Сервер зараз недоступний. Спробуй ще раз трохи пізніше.";

type Verdict = "awake" | "asleep" | "offline";
type EpisodeEnd = "awake" | "offline" | "limit";

type Episode = {
  ended: Promise<EpisodeEnd>;
  resolve: (end: EpisodeEnd) => void;
  timers: number[];
};

let episode: Episode | null = null;
let probeInFlight: Promise<Verdict> | null = null;
let wakeCount = 0;
let quietUntil = 0;
let readyTimer: number | undefined;
let notSent = new WeakSet<object>();
// A function, so that TypeScript does not narrow a value that changes across awaits.
const currentEpisode = (): Episode | null => episode;

/** True only for an outcome made here for a request that never left the browser. */
export function isNotSent(outcome: unknown): boolean {
  return (
    typeof outcome === "object" && outcome !== null && notSent.has(outcome)
  );
}

export function markNotSent<T extends object>(outcome: T): T {
  notSent.add(outcome);
  return outcome;
}

const isOffline = () =>
  typeof navigator !== "undefined" && navigator.onLine === false;
const isAsleepStatus = (status: number) =>
  status === 502 || status === 503 || status === 504;
const sleep = (ms: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function noteContact() {
  quietUntil = 0;
  useWakeStore.setState({ lastContact: Date.now() });
}

function ping(timeoutMs: number): Promise<Verdict | "network"> {
  const controller = new AbortController();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      controller.abort();
      resolve("asleep");
    }, timeoutMs);
    Promise.resolve()
      .then(() =>
        fetch("/api/health", {
          method: "GET",
          headers: { accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        }),
      )
      .then((response) =>
        resolve(isAsleepStatus(response.status) ? "asleep" : "awake"),
      )
      .catch(() => resolve("network"))
      .finally(() => window.clearTimeout(timer));
  });
}

async function checkHealth(): Promise<Verdict> {
  if (isOffline()) return "offline";
  const first = await ping(PROBE_TIMEOUT_MS);
  if (first === "awake") return first;
  // A check that hangs because the connection dropped looks like a sleep.
  if (isOffline()) return "offline";
  if (first === "asleep") return first;
  await sleep(RECHECK_MS);
  const second = await ping(PROBE_TIMEOUT_MS);
  if (second === "awake") return second;
  return second === "network" || isOffline() ? "offline" : second;
}

/** One health check shared by everyone who asks at the same moment. */
function probe(): Promise<Verdict> {
  if (probeInFlight) return probeInFlight;
  const began = Date.now();
  const contactBefore = useWakeStore.getState().lastContact;
  const running: Promise<Verdict> = checkHealth()
    .then((verdict) => {
      if (verdict === "awake") noteContact();
      // A response that arrived meanwhile is better proof than a slow ping.
      const { lastContact } = useWakeStore.getState();
      const answered =
        lastContact !== contactBefore && (lastContact ?? 0) >= began;
      return verdict === "asleep" && answered ? "awake" : verdict;
    })
    .finally(() => {
      if (probeInFlight === running) probeInFlight = null;
    });
  probeInFlight = running;
  return running;
}

function finish(current: Episode, end: EpisodeEnd) {
  if (episode !== current) return;
  episode = null;
  current.timers.forEach((id) => window.clearTimeout(id));
  const shown = useWakeStore.getState().status === "waking";

  if (end === "limit") quietUntil = Date.now() + QUIET_MS;
  if (end === "awake") {
    wakeCount += 1;
    noteContact();
  }

  if (end === "awake" && shown) {
    useWakeStore.setState({ status: "ready", ended: end });
    readyTimer = window.setTimeout(
      () => useWakeStore.setState({ status: "idle", startedAt: null }),
      READY_MS,
    );
  } else {
    useWakeStore.setState({ status: "idle", startedAt: null, ended: end });
  }
  current.resolve(end);

  // Every query: some "succeeded" with the empty data of a sleeping server.
  // Those still in flight or held are left to finish by themselves.
  if (end === "awake" && shown) {
    void webQueryClient.invalidateQueries(undefined, { cancelRefetch: false });
  }
}

async function poll(current: Episode) {
  let attempts = 1;
  let failures = 0;
  while (episode === current) {
    await sleep(
      failures
        ? RECHECK_MS
        : Math.min(
            BACKOFF_MAX_MS,
            BACKOFF_START_MS + attempts * BACKOFF_STEP_MS,
          ),
    );
    if (episode !== current) return;
    const result = isOffline() ? "offline" : await ping(POLL_TIMEOUT_MS);
    if (episode !== current) return;

    if (result === "awake" || result === "offline") {
      finish(current, result);
    } else if (result === "network") {
      failures += 1;
      if (failures >= 2) finish(current, "offline");
    } else {
      failures = 0;
      attempts += 1;
    }
  }
}

function startEpisode(began: number) {
  if (episode || Date.now() < quietUntil) return;
  window.clearTimeout(readyTimer);

  let resolve!: (end: EpisodeEnd) => void;
  const ended = new Promise<EpisodeEnd>((done) => {
    resolve = done;
  });
  const current: Episode = { ended, resolve, timers: [] };
  episode = current;
  useWakeStore.setState({ status: "idle", startedAt: began, ended: null });

  const contactAtStart = useWakeStore.getState().lastContact;
  const show = () => {
    const block = () => useWakeStore.setState({ status: "waking" });
    if (isOffline()) return finish(current, "offline");
    if (useWakeStore.getState().lastContact === contactAtStart) return block();
    // Something answered since the failed check. It may have been a cached
    // page, so only a new health check ends the wait.
    void checkHealth().then((verdict) => {
      if (episode !== current) return;
      if (verdict === "asleep") block();
      else finish(current, verdict);
    });
  };
  const graceLeft = began + GRACE_MS - Date.now();
  if (graceLeft <= 0) show();
  else current.timers.push(window.setTimeout(show, graceLeft));
  current.timers.push(
    window.setTimeout(
      () => finish(current, "limit"),
      began + WAKE_LIMIT_MS - Date.now(),
    ),
  );
  void poll(current);
}

/** The single check made when a page loads. */
export function checkBackendOnLoad(): Promise<void> {
  const began = Date.now();
  if (episode) return Promise.resolve();
  return probe().then((verdict) => {
    if (verdict === "asleep") startEpisode(began);
  });
}

function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () =>
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", abort);
    });
  });
}

export type Transport<T> = {
  policy: WakePolicy;
  signal?: AbortSignal;
  send: () => Promise<T>;
  /** HTTP status of a resolved value or of a rejection that carries one. */
  statusOf: (outcome: unknown) => number | undefined;
  /** A rejection without a status that means the answer never came. */
  isNetworkFailure: (error: unknown) => boolean;
  offlineError: () => Error;
  /** Outcome for a request held past the wake limit; resolves or throws. */
  limitOutcome: () => T;
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const unwrap = <T>(settled: Settled<T>): T => {
  if (settled.ok) return settled.value;
  throw settled.error;
};

async function attempt<T>(transport: Transport<T>) {
  let settled: Settled<T>;
  try {
    settled = { ok: true, value: await transport.send() };
  } catch (error) {
    settled = { ok: false, error };
  }
  const outcome = settled.ok ? settled.value : settled.error;
  const status = transport.statusOf(outcome);
  const failed =
    status !== undefined
      ? isAsleepStatus(status)
      : !settled.ok && transport.isNetworkFailure(settled.error);
  if (status !== undefined && !failed) noteContact();
  return { settled, failed };
}

export async function sendThroughWake<T>(transport: Transport<T>): Promise<T> {
  const { policy, signal } = transport;
  signal?.throwIfAborted();
  if (typeof window === "undefined") return transport.send();

  const began = Date.now();
  if (Date.now() < quietUntil) return unwrap((await attempt(transport)).settled);

  const offline = () => markNotSent(transport.offlineError());
  if (policy === "once") {
    if (isOffline()) throw offline();
    const { lastContact } = useWakeStore.getState();
    if (
      !episode &&
      (lastContact === null || Date.now() - lastContact > STALE_CONTACT_MS)
    ) {
      const verdict = await abortable(probe(), signal);
      if (verdict === "offline") throw offline();
      if (verdict === "asleep") startEpisode(began);
    }
  }
  for (let held = currentEpisode(); held; held = currentEpisode()) {
    const end = await abortable(held.ended, signal);
    if (end === "offline") throw offline();
    if (end === "limit") return transport.limitOutcome();
  }
  signal?.throwIfAborted();

  const wakesAtSend = wakeCount;
  let done = false;
  const slow = window.setTimeout(() => {
    if (episode) return;
    void probe().then((verdict) => {
      if (verdict === "asleep" && !done) startEpisode(began);
    });
  }, GRACE_MS);
  const first = await attempt(transport);
  done = true;
  window.clearTimeout(slow);

  if (!first.failed || signal?.aborted || Date.now() < quietUntil) {
    return unwrap(first.settled);
  }
  if (!episode && wakeCount === wakesAtSend) {
    const verdict = await abortable(probe(), signal);
    if (!episode && wakeCount === wakesAtSend) {
      if (verdict !== "asleep") return unwrap(first.settled);
      startEpisode(began);
    }
  }
  if (policy === "once") return unwrap(first.settled);
  const waking = currentEpisode();
  if (waking) {
    const end = await abortable(waking.ended, signal);
    if (end !== "awake") return unwrap(first.settled);
  }
  signal?.throwIfAborted();
  return unwrap((await attempt(transport)).settled);
}

/** Forgets everything; for tests only. */
export function resetBackendWake(state: Partial<WakeState> = {}) {
  episode?.timers.forEach((id) => window.clearTimeout(id));
  episode = null;
  probeInFlight = null;
  wakeCount = 0;
  quietUntil = 0;
  notSent = new WeakSet();
  window.clearTimeout(readyTimer);
  useWakeStore.setState({
    status: "idle",
    startedAt: null,
    ended: null,
    lastContact: null,
    quiet: false,
    ...state,
  });
}
