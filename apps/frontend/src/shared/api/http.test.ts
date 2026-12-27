import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isNotSent, resetBackendWake } from "../state/backendWake";
import { isAxiosAbort, webApi } from "./http";

const original = axios.defaults.adapter;
const sent = vi.fn(async (config: InternalAxiosRequestConfig) => ({
  data: "{}",
  status: 200,
  statusText: "OK",
  headers: {},
  config,
}));

beforeEach(() => {
  vi.useFakeTimers();
  resetBackendWake();
  sent.mockClear();
  axios.defaults.adapter = sent;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 503 })),
  );
});

afterEach(() => {
  axios.defaults.adapter = original;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const outcomes = async () => {
  const resolved = webApi.post("/api/x", {}, { validateStatus: () => true });
  const rejected = webApi
    .request({ url: "/api/x", method: "POST" })
    .catch((error) => error);
  await vi.advanceTimersByTimeAsync(180_000);
  return [await resolved, await rejected] as const;
};

describe("webApi and a sleeping backend", () => {
  it("marks the wake limit on a response and on a rejection", async () => {
    const [response, error] = await outcomes();
    expect(response.status).toBe(503);
    expect(response.data.message).toMatch(/недоступний/);
    expect(error).toBeInstanceOf(AxiosError);
    expect(error.response.status).toBe(503);
    expect(isNotSent(response)).toBe(true);
    expect(isNotSent(error)).toBe(true);
    expect(sent).not.toHaveBeenCalled();
  });

  it("marks an offline rejection of post and request", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    for (const call of [
      () => webApi.post("/api/x", {}, { validateStatus: () => true }),
      () => webApi.request({ url: "/api/x", method: "DELETE" }),
    ]) {
      const error = await call().catch((reason) => reason);
      expect(error.code).toBe("ERR_NETWORK");
      expect(isNotSent(error)).toBe(true);
    }
    expect(sent).not.toHaveBeenCalled();
  });

  it("cancels a held request like any axios request", async () => {
    const controller = new AbortController();
    const held = webApi
      .post("/api/x", {}, { signal: controller.signal })
      .catch((error) => error);
    await vi.advanceTimersByTimeAsync(3000);
    controller.abort();
    expect(isAxiosAbort(await held)).toBe(true);
    expect(sent).not.toHaveBeenCalled();
  });

  it("leaves analytics alone", async () => {
    await webApi.post("/api/events", {});
    expect(sent).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});
