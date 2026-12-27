"use client";

import { apiResult } from "../../../shared/api/apiResult";
import { fetchWithAuth } from "../../../shared/state/auth";
import type { ListProgress } from "../../../shared/lib/achievements";

export async function fetchAchievements(
  userId: string,
  signal?: AbortSignal
): Promise<ListProgress[]> {
  const response = await apiResult<{ lists?: ListProgress[] }>(
    await fetchWithAuth("/api/achievements", { signal }, userId),
  );

  if (!response.ok) {
    throw new Error("Не вдалося завантажити досягнення");
  }

  return Array.isArray(response.payload?.lists) ? response.payload.lists : [];
}
