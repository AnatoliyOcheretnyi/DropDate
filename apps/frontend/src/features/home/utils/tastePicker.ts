import type { Suggestion } from "../../../shared/lib/release";

/** The genres of the home page's chips: one poster is taken from each. */
export const POSTER_GENRES = [
  "action",
  "comedy",
  "drama",
  "scifi",
  "horror",
  "thriller",
  "romance",
  "adventure",
  "animation",
  "fantasy",
  "crime",
  "docs",
];
export const POSTER_COUNT = 12;
export const RECOMMENDATION_COUNT = 12;

export const suggestionKey = (item: Pick<Suggestion, "id" | "mediaType">) =>
  `${item.mediaType}:${item.id}`;

const decade = (item: Suggestion) => item.year!.slice(0, 3);

/**
 * Up to `count` posters, first one per genre from a decade not taken yet where
 * there is one, then whatever else was found. `groups` is one list per genre.
 */
export function selectPosters(
  groups: Suggestion[][],
  exclude: ReadonlySet<string>,
  count: number,
  currentYear: number,
): Suggestion[] {
  const taken = new Set(exclude);
  const decades = new Set<string>();
  const chosen: Suggestion[] = [];
  const usable = (item: Suggestion) =>
    Boolean(item.id && item.title && item.posterUrl && item.year) &&
    Number(item.year) <= currentYear &&
    !taken.has(suggestionKey(item));
  const take = (item: Suggestion) => {
    taken.add(suggestionKey(item));
    decades.add(decade(item));
    chosen.push(item);
  };

  for (const group of groups) {
    if (chosen.length >= count) break;
    const candidates = group.filter(usable);
    const item =
      candidates.find((entry) => !decades.has(decade(entry))) ?? candidates[0];
    if (item) take(item);
  }

  const longest = Math.max(0, ...groups.map((group) => group.length));
  for (let index = 0; index < longest && chosen.length < count; index += 1) {
    for (const group of groups) {
      const item = group[index];
      if (chosen.length < count && item && usable(item)) take(item);
    }
  }
  return chosen;
}

/** A pick made elsewhere (another tab) takes an unpicked place in the grid. */
export function withPicks(
  slots: Suggestion[],
  picks: Suggestion[],
): Suggestion[] {
  const shown = new Set(slots.map(suggestionKey));
  const missing = picks.filter((item) => !shown.has(suggestionKey(item)));
  if (!missing.length) return slots;
  const picked = new Set(picks.map(suggestionKey));
  const next = [...slots];
  for (let index = next.length - 1; index >= 0 && missing.length; index -= 1) {
    if (!picked.has(suggestionKey(next[index]))) next[index] = missing.pop()!;
  }
  return [...next, ...missing];
}

/** Fresh posters go everywhere but where the picked ones stand. */
export function replaceUnpicked(
  slots: Suggestion[],
  picked: ReadonlySet<string>,
  fresh: Suggestion[],
): Suggestion[] {
  let used = 0;
  return slots.map((item) =>
    picked.has(suggestionKey(item)) ? item : (fresh[used++] ?? item),
  );
}

export type Recommendation = { item: Suggestion; because: string };

/**
 * One from each picked title in turn, without repeats and without the picked
 * ones. A title found twice is credited to the first that offered it.
 */
export function mergeSimilar(
  sources: { key: string; title: string; items: Suggestion[] }[],
): Recommendation[] {
  const seen = new Set(sources.map((source) => source.key));
  const merged: Recommendation[] = [];
  const longest = Math.max(0, ...sources.map((source) => source.items.length));
  for (let index = 0; index < longest; index += 1) {
    for (const source of sources) {
      const item = source.items[index];
      if (!item || seen.has(suggestionKey(item))) continue;
      seen.add(suggestionKey(item));
      merged.push({ item, because: source.title });
    }
  }
  return merged;
}
