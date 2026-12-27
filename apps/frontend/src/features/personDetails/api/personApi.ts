"use client";

import { requestApi } from "../../../shared/api/http";
import { apiResult } from "../../../shared/api/apiResult";
import { fetchWithAuth } from "../../../shared/state/auth";
import type { Person, PersonPick, PersonRole } from "../../../shared/lib/release";

type PersonResponse = { person: Person };
type PersonPickResponse = { pick: PersonPick | null };

export async function fetchPerson(
  id: number,
  signal?: AbortSignal
): Promise<Person | null> {
  const response = await requestApi<PersonResponse>({
    url: "/api/person",
    method: "GET",
    params: { id },
    signal,
  });
  return response.ok ? response.payload?.person ?? null : null;
}

export async function fetchPersonPick(
  id: number,
  role: PersonRole,
  userId: string,
  signal?: AbortSignal
): Promise<PersonPick | null> {
  const response = await apiResult<PersonPickResponse>(
    await fetchWithAuth(
      `/api/person/recommend?${new URLSearchParams({ id: String(id), role })}`,
      { signal },
      userId,
    ),
  );
  return response.ok ? response.payload?.pick ?? null : null;
}
