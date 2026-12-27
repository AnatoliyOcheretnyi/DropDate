import type { ApiResult } from "./http";

/** The same shape `requestApi` gives, for a fetch response. */
export async function apiResult<T>(response: Response): Promise<ApiResult<T>> {
  return {
    ok: response.ok,
    payload: (await response.json().catch(() => null)) as T | null,
    status: response.status,
  };
}
