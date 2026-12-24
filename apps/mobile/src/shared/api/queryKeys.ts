export const queryKeys = {
  home: (limit = 18) => ["home", limit] as const,
  search: (query: string, page = 1) => ["search", query, page] as const,
  suggestions: (query: string) => ["suggestions", query] as const,
  details: (mediaType: string, id: number) =>
    ["details", mediaType, id] as const,
  saved: ["saved"] as const,
  recommendations: ["recommendations", "me"] as const,
  dailyPick: ["recommendations", "daily"] as const,
  continueWatching: (userId: string | undefined) =>
    ["episodes", "continue", userId] as const,
  taste: (kind: string) => ["taste", kind] as const,
  tasteNext: (kind: string) => ["taste", kind, "next"] as const,
  tasteOnboarding: ["taste", "onboarding"] as const,
  notifications: ["notifications"] as const,
  followedPeople: ["people", "follows"] as const,
  person: (id: number) => ["person", id] as const,
  moodQuestions: ["mood", "questions"] as const,
  matchQuestions: ["match", "questions"] as const,
  gameQuestions: (mode: string, count: number) =>
    ["games", mode, count] as const,
  friends: ["friends"] as const,
  friendSearch: (query: string) => ["friends", "search", query] as const,
  friendSaved: (friendId: string) => ["friends", friendId, "saved"] as const,
  achievements: ["achievements", "me"] as const,
  friendAchievements: (friendId: string) =>
    ["achievements", "friend", friendId] as const,
  episodeProgress: (userId: string | undefined, tmdbId: number) =>
    ["episodes", userId, tmdbId] as const,
  // Under the progress key, so invalidating progress covers it too.
  seriesTracking: (userId: string | undefined, tmdbId: number) =>
    ["episodes", userId, tmdbId, "tracking"] as const,
  episodeMetadata: (tmdbId: number, season: number) =>
    ["episodes", "metadata", tmdbId, season] as const,
  socialActivity: ["social", "activity"] as const,
  sharedLists: ["social", "lists"] as const,
  sharedListItems: (id: string) => ["social", "lists", id, "items"] as const,
  publicList: (token: string) => ["social", "public-list", token] as const,
  gameStats: ["games", "stats"] as const,
  gameLeaderboard: ["games", "leaderboard"] as const,
  gameChallenges: ["games", "challenges"] as const,
} as const;
