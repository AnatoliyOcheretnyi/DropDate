"use client";

import axios, {
  AxiosError,
  CanceledError,
  type AxiosAdapter,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import {
  markNotSent,
  sendThroughWake,
  WAKE_LIMIT_MESSAGE,
  type WakePolicy,
} from "../state/backendWake";
import { bypassesWake, defaultWakePolicy } from "./backendFetch";

declare module "axios" {
  interface AxiosRequestConfig {
    wake?: WakePolicy;
  }
}

export type ApiResult<T> = {
  ok: boolean;
  payload: T | null;
  status: number;
};

type ApiErrorPayload = {
  message?: string;
  error?: string;
};

const NETWORK_CODES = ["ERR_NETWORK", "ECONNABORTED", "ETIMEDOUT"];

function wakeLimitResponse(config: InternalAxiosRequestConfig) {
  const response: AxiosResponse = markNotSent({
    data: JSON.stringify({ message: WAKE_LIMIT_MESSAGE }),
    status: 503,
    statusText: "Service Unavailable",
    headers: { "content-type": "application/json" },
    config,
  });
  if (!config.validateStatus || config.validateStatus(response.status)) {
    return response;
  }
  throw markNotSent(
    new AxiosError(
      "Request failed with status code 503",
      AxiosError.ERR_BAD_RESPONSE,
      config,
      undefined,
      response,
    ),
  );
}

const wakeAdapter: AxiosAdapter = async (config) => {
  const send = () => axios.getAdapter(axios.defaults.adapter)(config);
  if (bypassesWake(config.url ?? "")) return send();
  const signal = config.signal as AbortSignal | undefined;

  try {
    return await sendThroughWake<AxiosResponse>({
      policy: config.wake ?? defaultWakePolicy(config.method),
      signal,
      send,
      statusOf: (outcome) => {
        const value = outcome as {
          status?: number;
          response?: { status?: number };
        };
        return axios.isAxiosError(outcome)
          ? value.response?.status
          : value?.status;
      },
      isNetworkFailure: (error) =>
        axios.isAxiosError(error) && NETWORK_CODES.includes(error.code ?? ""),
      offlineError: () =>
        new AxiosError("Network Error", AxiosError.ERR_NETWORK, config),
      limitOutcome: () => wakeLimitResponse(config),
    });
  } catch (error) {
    // An abort while held must look like any cancelled axios request.
    if (signal?.aborted && !axios.isCancel(error)) {
      throw new CanceledError(undefined, config);
    }
    throw error;
  }
};

export const webApi = axios.create({
  adapter: wakeAdapter,
  withCredentials: true,
  headers: {
    accept: "application/json",
  },
});

export async function requestApi<T>(
  config: AxiosRequestConfig
): Promise<ApiResult<T>> {
  const response = await webApi.request<T>({
    validateStatus: () => true,
    ...config,
  });

  return {
    ok: response.status >= 200 && response.status < 300,
    payload: (response.data as T | undefined) ?? null,
    status: response.status,
  };
}

export function getApiErrorMessage(error: unknown, fallback: string) {
  if (axios.isAxiosError(error)) {
    const payload = error.response?.data as ApiErrorPayload | undefined;
    return payload?.message || payload?.error || error.message || fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

export function isAxiosAbort(error: unknown) {
  return (
    (error instanceof AxiosError && error.code === "ERR_CANCELED") ||
    (error instanceof Error && error.name === "CanceledError")
  );
}
