import "server-only";

import { NextResponse } from "next/server";

// All visitors may share one request limit of the backend, so the site keeps a
// few public answers in memory. Not Next's fetch cache: it would also keep a
// partial or empty answer, and serve a stale one while refreshing.
const MAX_ENTRIES = 200;
const entries = new Map<string, { body: unknown; until: number }>();

type Answer = { items?: unknown; partial?: unknown; meta?: { day?: unknown } };

export function clearPublicCache() {
  entries.clear();
}

/** The path and every parameter: a different question gets its own answer. */
export function cacheKey(path: string, params: URLSearchParams) {
  const sorted = new URLSearchParams(params);
  sorted.sort();
  return `${path}?${sorted}`;
}

/**
 * Only a complete 200 with something in it is kept, until the moment `keepUntil`
 * gives for it. Everything else reaches the backend again.
 */
export async function withPublicCache(
  key: string,
  keepUntil: (answer: Answer) => number,
  load: () => Promise<Response>,
): Promise<Response> {
  const hit = entries.get(key);
  if (hit && hit.until > Date.now()) return NextResponse.json(hit.body);
  entries.delete(key);

  const response = await load();
  if (response.status !== 200) return response;
  const answer: Answer | null = await response.clone().json().catch(() => null);
  if (!answer || !Array.isArray(answer.items) || !answer.items.length || answer.partial) {
    return response;
  }
  const until = keepUntil(answer);
  if (until > Date.now()) {
    // The parameters come from the reader, so the size is limited.
    if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
    entries.set(key, { body: answer, until });
  }
  return response;
}
