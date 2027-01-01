// The backend keeps the same lists in handlers_events.go;
// analyticsContract.test.ts fails when the two differ.
export const ANALYTICS_EVENTS = [
  "page_view",
  "world_country_selected",
  "recommendations_shown",
  "recommendation_opened",
  "recommendation_feedback",
  "title_watched",
  "taste_onboarding_started",
  "taste_onboarding_completed",
  "daily_pick_revealed",
  "daily_pick_saved",
  "daily_pick_disliked",
  "title_saved",
  "save_login_prompted",
  "save_replayed",
  "taste_picks_started",
  "taste_picks_shown",
  "premiere_reminder_set",
  "daily_frame_started",
  "daily_frame_finished",
  "mood_started",
  "signup_opened",
  "signup_submitted",
  "signup_completed",
  "offline_opened",
] as const;

type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];

export type AnalyticsProperties = Record<string, string | number | boolean | null>;

declare global {
  interface Window {
    dataLayer?: Array<Record<string, unknown>>;
  }
}

const STATIC_ROUTES = [
  "/",
  "/search",
  "/saved",
  "/calendar",
  "/mood",
  "/vibe",
  "/bridge",
  "/world",
  "/changelog",
  "/profile",
  "/friends",
  "/friends/activity",
  "/games",
  "/auth/verify",
  "/auth/reset",
  "/offline",
  "/privacy",
  "/terms",
  "/support",
];

// Order matters: static routes are matched first.
const DYNAMIC_ROUTES: Array<[RegExp, string]> = [
  [/^\/friends\/lists\/[^/]+$/, "/friends/lists/[listId]"],
  [/^\/friends\/(?!lists$)[^/]+$/, "/friends/[id]"],
  [/^\/games\/[^/]+$/, "/games/[game]"],
  [/^\/title\/[^/]+\/[^/]+$/, "/title/[mediaType]/[id]"],
  [/^\/person\/[^/]+$/, "/person/[id]"],
  [/^\/shared\/[^/]+$/, "/shared/[token]"],
];

/** The route pattern of a path, so that ids, tokens and queries never leave the browser. */
export function routeTemplate(pathname: string): string {
  const path = pathname.split(/[?#]/)[0].replace(/(.)\/+$/, "$1");
  if (STATIC_ROUTES.includes(path)) return path;
  return DYNAMIC_ROUTES.find(([pattern]) => pattern.test(path))?.[1] ?? "/other";
}

export const ANALYTICS_ROUTES = [
  ...STATIC_ROUTES,
  ...DYNAMIC_ROUTES.map(([, route]) => route),
  "/other",
];
export const ANALYTICS_SURFACES = [
  "home",
  "world",
  "guest_home",
  "calendar",
  "games",
  "mood",
  "title",
  "saved",
];
export const ANALYTICS_MEDIA_TYPES = ["movie", "tv"];
export const ANALYTICS_LIST_TYPES = [
  "follow",
  "watchlist",
  "favorite",
  "liked",
  "watched",
  "disliked",
];

// The backend rejects a whole event for one unknown key or value, so only these
// leave the browser.
const oneOf = (values: string[]) => (value: unknown) =>
  typeof value === "string" && values.includes(value);

const SENT_PROPERTIES: Record<string, (value: unknown) => boolean> = {
  route: oneOf(ANALYTICS_ROUTES),
  surface: oneOf(ANALYTICS_SURFACES),
  mediaType: oneOf(ANALYTICS_MEDIA_TYPES),
  listType: oneOf(ANALYTICS_LIST_TYPES),
  count: (value) =>
    typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 50,
};

// Set while an offline_opened event still waits for the network.
const OFFLINE_OPENED_KEY = "dropdate:offline-opened";

function keepOfflineOpened() {
  try {
    window.sessionStorage.setItem(OFFLINE_OPENED_KEY, "1");
  } catch {
    // Blocked storage: the event is lost.
  }
}

function sendKeptOfflineOpened() {
  try {
    if (window.sessionStorage.getItem(OFFLINE_OPENED_KEY) === null) return;
    // Removed first, so that two answers arriving together send it once.
    window.sessionStorage.removeItem(OFFLINE_OPENED_KEY);
    send("offline_opened", {});
  } catch {
    // Blocked storage: there is nothing kept to send.
  }
}

function send(event: AnalyticsEvent, properties: AnalyticsProperties) {
  // Counting is best effort: nothing here may reach the person or the caller.
  try {
    const sent = Object.fromEntries(
      Object.entries(SENT_PROPERTIES)
        .filter(([key, allows]) => allows(properties[key]))
        .map(([key]) => [key, properties[key]]),
    );
    void fetch("/api/events", {
      method: "POST",
      keepalive: true,
      credentials: "omit",
      // The page address may hold search text or a token.
      referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, properties: sent }),
    }).then(
      // Any answer, a refusal too, means that the network is back.
      sendKeptOfflineOpened,
      () => {
        if (event === "offline_opened") keepOfflineOpened();
      },
    );
  } catch {
    // Ignored for the same reason.
  }
}

export function track(event: AnalyticsEvent, properties: AnalyticsProperties = {}) {
  if (typeof window === "undefined") return;

  const detail = { event, ...properties };
  window.dataLayer?.push(detail);
  window.dispatchEvent(new CustomEvent("dropdate:analytics", { detail }));
  send(event, properties);
}
