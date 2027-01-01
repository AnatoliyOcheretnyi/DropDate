import { useSyncExternalStore } from "react";

const noSubscription = () => () => {};
const unknown = () => null;

/**
 * For anything that depends on the clock or the time zone. Page HTML is built
 * once and read on another day, so it gets `null` there and during hydration;
 * the browser's own value follows right after. `read` must return the same
 * primitive while nothing changed.
 */
export function useBrowserValue<T extends string | number>(
  read: () => T,
): T | null {
  return useSyncExternalStore<T | null>(noSubscription, read, unknown);
}
