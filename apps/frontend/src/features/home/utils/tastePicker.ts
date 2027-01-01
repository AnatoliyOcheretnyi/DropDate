import type { Suggestion } from "../../../shared/lib/release";

/** Suggestion extended with optional vote count from /api/discover. */
export type DiscoverSuggestion = Suggestion & {
  voteCount?: number;
  vote_count?: number;
};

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

const CYRILLIC_RE = /[А-Яа-яІіЇїЄєҐґ]/;

const hasUkrainianTitle = (item: DiscoverSuggestion): boolean =>
  Boolean(item.translation?.fields?.includes("title")) ||
  CYRILLIC_RE.test(item.title);

const getVoteCount = (item: DiscoverSuggestion): number | null => {
  const value = item.voteCount ?? item.vote_count;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const sortByUkrainianAndVotes = (
  group: DiscoverSuggestion[],
): DiscoverSuggestion[] =>
  group
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ukDiff =
        Number(hasUkrainianTitle(b.item)) - Number(hasUkrainianTitle(a.item));
      if (ukDiff !== 0) return ukDiff;
      const votesA = getVoteCount(a.item) ?? -1;
      const votesB = getVoteCount(b.item) ?? -1;
      if (votesB !== votesA) return votesB - votesA;
      return a.index - b.index;
    })
    .map(({ item }) => item);

/**
 * Up to `count` posters, first one per genre from a decade not taken yet where
 * there is one, then whatever else was found. `groups` is one list per genre.
 * When any item includes a vote count (`voteCount` or `vote_count`), items are
 * ordered with Ukrainian titles first and highest vote count descending; if no
 * vote count is present, the incoming order is kept as-is.
 */
export function selectPosters(
  groups: DiscoverSuggestion[][],
  exclude: ReadonlySet<string>,
  count: number,
  currentYear: number,
): Suggestion[] {
  const hasVotes = groups.some((group) =>
    group.some((item) => getVoteCount(item) !== null),
  );
  const orderedGroups = hasVotes ? groups.map(sortByUkrainianAndVotes) : groups;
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

  for (const group of orderedGroups) {
    if (chosen.length >= count) break;
    const candidates = group.filter(usable);
    const item =
      candidates.find((entry) => !decades.has(decade(entry))) ?? candidates[0];
    if (item) take(item);
  }

  const longest = Math.max(0, ...orderedGroups.map((group) => group.length));
  for (let index = 0; index < longest && chosen.length < count; index += 1) {
    for (const group of orderedGroups) {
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
