import type { MetadataRoute } from "next";
import { parseTitleParams } from "../src/features/titleDetails/server/titleMetadata";

// Refresh the map and its three independently cached lists every five minutes on demand.
export const revalidate = 300;

const pages = ["/", "/world", "/mood", "/games", "/bridge", "/changelog", "/privacy", "/terms", "/support", "/account/delete"];

async function titlePaths(path: string): Promise<string[]> {
  try {
    const url = new URL(path, process.env.BACKEND_URL || "http://localhost:8080");
    url.searchParams.set("limit", "18");
    const response = await fetch(url, {
      next: { revalidate },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return [];

    const data = await response.json();
    const paths: string[] = [];
    for (const list of [data?.movies, data?.series]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item?.id !== "number") continue;
        const route = parseTitleParams({ mediaType: item.mediaType, id: String(item.id) });
        if (route) paths.push(`/title/${route.mediaType}/${route.id}`);
      }
    }
    return paths;
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://drop-date.com";
  const lists = await Promise.all(["/upcoming", "/popular", "/top-rated"].map(titlePaths));
  const paths = new Set([...pages, ...lists.flat()]);
  return Array.from(paths, path => ({ url: new URL(path, base).href }));
}
