import { act, cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queueGuestSave, useGuestSaves } from "../../features/saved/store/guestSaves";
import {
  SERVICE_WORKER_ENABLED,
  setOfflineOwner,
  writeOfflineList,
} from "../lib/offlineList";
import {
  removeServiceWorker,
  ServiceWorkerRegistration,
} from "./ServiceWorkerRegistration";

const postMessage = vi.fn();
const register = vi.fn(async () => ({}));
const unregister = vi.fn(async () => true);
const sw = {
  register,
  ready: Promise.resolve({ active: { postMessage } }),
  getRegistrations: async () => [{ unregister }],
};
const release = (n: number) => ({
  id: `${n}`,
  title: `t${n}`,
  type: "movie" as const,
  nextRelease: "",
  source: "tmdb",
  status: "released" as const,
  posterUrl: `https://image.tmdb.org/t/p/w500/${n}.jpg`,
});
const poster = (n: number) => `https://image.tmdb.org/t/p/w185/${n}.jpg`;
const sent = () => postMessage.mock.lastCall?.[0];
const settle = () => act(() => vi.advanceTimersByTimeAsync(400));

beforeEach(() => {
  localStorage.clear();
  useGuestSaves.setState({ items: [], owner: undefined });
  vi.useFakeTimers();
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: sw,
  });
  [postMessage, register, unregister].forEach((mock) => mock.mockClear());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("service worker registration", () => {
  it("does nothing outside production", async () => {
    render(<ServiceWorkerRegistration />);
    await settle();
    expect(register).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("registers the worker of this build in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "b7");
    render(<ServiceWorkerRegistration />);
    expect(register).toHaveBeenCalledWith("/sw.js?build=b7", {
      updateViaCache: "none",
    });
  });

  it("sends the new posters when an account's list arrives in the same tab", async () => {
    vi.stubEnv("NODE_ENV", "production");
    render(<ServiceWorkerRegistration />);
    await settle();
    expect(sent()).toEqual({ type: "posters", urls: [] });

    await act(async () => {
      setOfflineOwner("u1");
      writeOfflineList("u1", [release(1)]);
    });
    await settle();
    expect(sent()).toEqual({ type: "posters", urls: [poster(1)] });

    await act(async () => writeOfflineList("u1", [release(1), release(2)]));
    await settle();
    expect(sent().urls.sort()).toEqual([poster(1), poster(2)]);
  });

  it("follows the guest's queue", async () => {
    vi.stubEnv("NODE_ENV", "production");
    render(<ServiceWorkerRegistration />);
    await settle();
    await act(async () => {
      queueGuestSave(
        {
          tmdbId: 3,
          mediaType: "movie",
          title: "t3",
          status: "",
          nextRelease: "",
          posterUrl: release(3).posterUrl,
        },
        ["follow"],
      );
    });
    await settle();
    expect(sent()).toEqual({ type: "posters", urls: [poster(3)] });
  });

  it("switched off, removes the worker, its caches and the list", async () => {
    const deleted: string[] = [];
    vi.stubGlobal("caches", {
      keys: async () => ["dd-shell-b1", "other"],
      delete: async (name: string) => deleted.push(name),
    });
    setOfflineOwner("u1");
    await removeServiceWorker();
    expect(unregister).toHaveBeenCalled();
    expect(deleted).toContain("dd-shell-b1");
    expect(deleted).not.toContain("other");
    expect(localStorage.length).toBe(0);
  });

  it("has its off switch set the same as the worker's", () => {
    const worker = readFileSync(
      path.join(__dirname, "../../../public/sw.js"),
      "utf8",
    );
    expect(worker).toContain(`const ENABLED = ${SERVICE_WORKER_ENABLED};`);
  });
});
