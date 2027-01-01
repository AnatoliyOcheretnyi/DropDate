import { apiResult } from "../../../shared/api/apiResult";
import { backendFetch } from "../../../shared/api/backendFetch";
import { fetchWithAuth } from "../../../shared/state/auth";

/** A signed-in request renews an expired session; both only read. */
const postRead = (
  url: string,
  body: unknown,
  accessToken?: string | null,
  signal?: AbortSignal,
) =>
  (accessToken ? fetchWithAuth : backendFetch)(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
    wake: "repeat",
  });

export type MoodOption = {
  id: string;
  label: string;
  emoji?: string;
};

export type MoodQuestion = {
  id: string;
  title: string;
  type: string;
  options: MoodOption[];
};

export type MoodNextResponse = {
  question?: MoodQuestion;
  done: boolean;
  answered: number;
  meta: { depth: string; version: number };
};

export type MoodPick = {
  tmdbId: number;
  mediaType: "movie";
  title: string;
  year?: string;
  posterUrl?: string;
  rating?: number;
  reason?: string;
};

export type MoodPicksResponse = {
  items: MoodPick[];
  meta: { count: number; relaxed: string[]; generatedAt: string };
};

export type MoodPicksRequest = {
  depth: string;
  answers: Record<string, string>;
  count?: number;
  excludeTmdbIds?: number[];
};

/** fetchMoodNext asks the backend for the next adaptive question (or done). */
export async function fetchMoodNext(
  depth: string,
  answers: Record<string, string>,
  accessToken?: string | null,
  signal?: AbortSignal
): Promise<MoodNextResponse> {
  const response = await apiResult<MoodNextResponse>(
    await postRead("/api/mood/next", { depth, answers }, accessToken, signal),
  );
  if (!response.ok) {
    throw new Error("Не вдалося завантажити наступне питання");
  }
  return response.payload ?? {
    done: true,
    answered: 0,
    meta: { depth, version: 0 },
  };
}

/** fetchMoodPicks resolves answers into movie picks. */
export async function fetchMoodPicks(
  request: MoodPicksRequest,
  accessToken?: string | null,
  signal?: AbortSignal
): Promise<MoodPicksResponse> {
  const response = await apiResult<
    MoodPicksResponse & { error?: string; message?: string }
  >(
    await postRead(
      "/api/mood/picks",
      { mode: "guided", ...request },
      accessToken,
      signal,
    ),
  );

  if (!response.ok) {
    throw new Error(
      response.payload?.error ||
        response.payload?.message ||
        "Не вдалося підібрати фільми"
    );
  }

  return (
    response.payload ?? {
      items: [],
      meta: { count: 0, relaxed: [], generatedAt: "" },
    }
  );
}
