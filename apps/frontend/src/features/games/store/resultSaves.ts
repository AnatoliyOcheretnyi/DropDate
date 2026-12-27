"use client";

import { create } from "zustand";
import { fetchWithAuth } from "../../../shared/state/auth";

export type GameResult = { userId?: string; body: string };

type ResultSaves = {
  /** Results the server did not confirm; kept until the person resends them. */
  failed: GameResult[];
  save: (result: GameResult) => Promise<boolean>;
};

/** Not repeated by itself: a second send could add a second row. */
export const useResultSaves = create<ResultSaves>((set) => ({
  failed: [],
  save: async (result) => {
    let ok = false;
    try {
      const response = await fetchWithAuth(
        "/api/games/results",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: result.body,
        },
        result.userId,
      );
      ok = response.ok;
    } catch {
      ok = false;
    }
    set(({ failed }) => ({
      failed: ok
        ? failed.filter((item) => item !== result)
        : failed.includes(result)
          ? failed
          : [...failed, result],
    }));
    return ok;
  },
}));
