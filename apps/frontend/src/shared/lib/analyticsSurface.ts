const PAGES: Record<string, string> = {
  "/calendar": "calendar",
  "/games": "games",
  "/mood": "mood",
  "/saved": "saved",
  "/world": "world",
};

// Kept apart from analytics.ts: tests that mock it keep the real surface.
/** The surface of the page that is open now, to spread into event properties. */
export function currentSurface(isGuest: boolean): { surface?: string } {
  if (typeof window === "undefined") return {};
  const path = window.location.pathname.replace(/(.)\/+$/, "$1");

  if (path === "/") return { surface: isGuest ? "guest_home" : "home" };
  if (path.startsWith("/games/")) return { surface: "games" };
  if (path.startsWith("/title/")) return { surface: "title" };
  return path in PAGES ? { surface: PAGES[path] } : {};
}
