"use client";

import { useEffect } from "react";
import {
  GUEST_SAVES_KEY,
  useGuestSaves,
} from "../../features/saved/store/guestSaves";
import {
  clearOfflineList,
  OFFLINE_LIST_EVENT,
  OFFLINE_LIST_KEY,
  offlinePosterUrls,
  SERVICE_WORKER_ENABLED,
} from "../lib/offlineList";

// Several changes in one moment make one message.
const SEND_DELAY_MS = 300;

/** The second half of the off switch: a worker must not be registered anew. */
export async function removeServiceWorker() {
  clearOfflineList();
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((entry) => entry.unregister()));
  if (typeof caches === "undefined") return;
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith("dd-"))
      .map((name) => caches.delete(name)),
  );
}

/** Registers public/sw.js and keeps it told which posters the list needs. */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    if (!SERVICE_WORKER_ENABLED) {
      void removeServiceWorker().catch(() => {});
      return;
    }

    // Without a worker the site works as before, so a failure stays quiet.
    navigator.serviceWorker
      .register(`/sw.js?build=${process.env.NEXT_PUBLIC_BUILD_ID}`, {
        updateViaCache: "none",
      })
      .catch(() => {});

    let timer: number | undefined;
    const send = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void navigator.serviceWorker.ready.then((registration) =>
          registration.active?.postMessage({
            type: "posters",
            urls: offlinePosterUrls(),
          }),
        );
      }, SEND_DELAY_MS);
    };
    const onStorage = ({ key }: StorageEvent) => {
      if (key === null || key === OFFLINE_LIST_KEY || key === GUEST_SAVES_KEY)
        send();
    };
    send();
    window.addEventListener(OFFLINE_LIST_EVENT, send);
    window.addEventListener("storage", onStorage);
    const unsubscribe = useGuestSaves.subscribe((next, previous) => {
      if (next.items !== previous.items || next.owner !== previous.owner) send();
    });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(OFFLINE_LIST_EVENT, send);
      window.removeEventListener("storage", onStorage);
      unsubscribe();
    };
  }, []);

  return null;
}
