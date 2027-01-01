"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";

const order = [
  "continue", "released", "chart", "tonight", "discovery", "gems", "country", "people",
  "upcoming", "new", "chips",
] as const;
type Rail = (typeof order)[number];
type Rows = Partial<Record<Rail, string[]>>;
type Title = { mediaType: string; id: number } | { mediaType?: string; tmdbId?: number };

const Rails = createContext<{
  rows: Rows;
  register: (rail: Rail, keys: string[]) => () => void;
} | null>(null);

export function HomeRails({ children }: { children: ReactNode }) {
  const [rows, setRows] = useState<Rows>({});
  const [register] = useState(() => (rail: Rail, keys: string[]) => {
    setRows((previous) => ({ ...previous, [rail]: keys }));
    return () => setRows((previous) => ({ ...previous, [rail]: [] }));
  });
  return <Rails.Provider value={{ rows, register }}>{children}</Rails.Provider>;
}

function titleKey(item: Title) {
  const id = "id" in item && typeof item.id === "number" ? item.id :
    "tmdbId" in item ? item.tmdbId : undefined;
  return id ? `${item.mediaType ?? "tv"}:${id}` : "";
}

// Recompute in page order even when a lower query finishes first.
export function selectRail<T extends Title>(items: T[], earlier: string[], limit: number) {
  const seen = new Set(earlier);
  const fresh = items.filter((item) => {
    const key = titleKey(item);
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return (fresh.length >= 4 ? fresh : items).slice(0, limit);
}

export function useHomeRail<T extends Title>(rail: Rail, items: T[], limit = Infinity) {
  const context = useContext(Rails);
  const earlier = order.slice(0, order.indexOf(rail)).flatMap((name) => context?.rows[name] ?? []);
  const visible = context && rail !== "chart"
    ? selectRail(items, earlier, limit)
    : items.slice(0, limit);
  // Query consumers often construct new arrays on every render.
  const keys = visible.map(titleKey).filter(Boolean).join(",");
  const register = context?.register;
  useEffect(() => register?.(rail, keys ? keys.split(",") : []), [keys, rail, register]);
  return visible;
}
