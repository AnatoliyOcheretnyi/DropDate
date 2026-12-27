"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Details } from "../../../shared/lib/release";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";
import { useSharedLists } from "../../friends/hooks/useSharedLists";

export function AddToSharedList({ details }: { details: Details }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const [state, setState] = useState("");
  const lists = useSharedLists();
  if (!user || !lists.data?.length) return null;

  const add = async (id: string) => {
    setState("loading");
    try {
      const response = await fetchWithAuth(
        `/api/social/lists/items?listId=${encodeURIComponent(id)}`,
        {
          method: "POST",
          wake: "repeat",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tmdbId: details.id,
            mediaType: details.mediaType,
            title: details.title,
            posterUrl: details.posterUrl,
          }),
        },
        user.id,
      );
      if (!response.ok) {
        setState("error");
        return;
      }
      setState("added");
      void client.invalidateQueries({ queryKey: ["shared-list-items", user.id, id] });
      void client.invalidateQueries({ queryKey: ["shared-lists", user.id] });
    } catch {
      setState("error");
    }
  };

  return (
    <div className="shared-list-action">
      <select
        defaultValue=""
        onChange={(event) => event.target.value && void add(event.target.value)}
      >
        <option value="">+ До спільного списку</option>
        {lists.data.map((list) => (
          <option key={list.ID} value={list.ID}>{list.Name}</option>
        ))}
      </select>
      {state === "added" ? <span>Додано ✓</span> : state === "error" ? <span>Помилка</span> : null}
    </div>
  );
}
