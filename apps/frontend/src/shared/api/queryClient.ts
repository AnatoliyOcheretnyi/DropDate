"use client";

import { QueryClient } from "@tanstack/react-query";

const isServer = typeof window === "undefined";

const createQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60,
        // On the server a finite time starts a timer that holds every render's
        // data in memory; without it the client goes away with the render.
        gcTime: isServer ? Infinity : 1000 * 60 * 30,
        refetchOnWindowFocus: false,
        retry: 1,
      },
    },
  });

/** The browser's one client. Server renders must use `queryClientForRender`. */
export const webQueryClient = createQueryClient();

/**
 * A client shared between server renders keeps the first data it saw, so a
 * regenerated page would go on showing the old films, or none at all.
 */
export const queryClientForRender = () =>
  isServer ? createQueryClient() : webQueryClient;
