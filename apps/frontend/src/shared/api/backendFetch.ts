"use client";

import {
  markNotSent,
  sendThroughWake,
  WAKE_LIMIT_MESSAGE,
  type WakePolicy,
} from "../state/backendWake";

export type { WakePolicy };

/** Health and analytics never wait for, or wake, anything. */
export const bypassesWake = (url: string) =>
  /^\/api\/(health|events)(?=$|[/?#])/.test(url);

export const defaultWakePolicy = (method = "GET"): WakePolicy =>
  ["GET", "HEAD"].includes(method.toUpperCase()) ? "repeat" : "once";

/** fetch for app APIs that survives a sleeping backend. String bodies only. */
export function backendFetch(
  input: string,
  init?: RequestInit & { wake?: WakePolicy },
): Promise<Response> {
  const { wake, ...rest } = init ?? {};
  const send = () => (init ? fetch(input, rest) : fetch(input));
  if (bypassesWake(input)) return send();

  return sendThroughWake<Response>({
    policy: wake ?? defaultWakePolicy(rest.method),
    signal: rest.signal ?? undefined,
    send,
    statusOf: (outcome) =>
      (outcome as { status?: number } | undefined)?.status,
    isNetworkFailure: (error) =>
      (error as { name?: string } | undefined)?.name !== "AbortError",
    offlineError: () => new TypeError("Failed to fetch"),
    limitOutcome: () =>
      markNotSent(
        new Response(JSON.stringify({ message: WAKE_LIMIT_MESSAGE }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
  });
}
