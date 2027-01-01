import { afterEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_SURFACES } from "./analytics";
import { currentSurface } from "./analyticsSurface";

const open = (path: string) => window.history.replaceState(null, "", path);

afterEach(() => {
  vi.unstubAllGlobals();
  open("/");
});

describe("currentSurface", () => {
  it.each([
    ["/calendar", "calendar"],
    ["/calendar/?x=1", "calendar"],
    ["/games", "games"],
    ["/games/frame", "games"],
    ["/mood", "mood"],
    ["/title/movie/550", "title"],
    ["/saved#top", "saved"],
    ["/world", "world"],
  ])("names %s as %s for a guest and an account", (path, surface) => {
    open(path);
    expect(currentSurface(true)).toEqual({ surface });
    expect(currentSurface(false)).toEqual({ surface });
    expect(ANALYTICS_SURFACES).toContain(surface);
  });

  it("tells the guest home from the account home", () => {
    open("/?taste=1");
    expect(currentSurface(true)).toEqual({ surface: "guest_home" });
    expect(currentSurface(false)).toEqual({ surface: "home" });
  });

  it.each(["/search", "/offline", "/profile", "/title", "/moody"])(
    "gives no surface for %s",
    (path) => {
      open(path);
      expect(currentSurface(true)).toEqual({});
    },
  );

  it("gives no surface without a window", () => {
    vi.stubGlobal("window", undefined);
    expect(currentSurface(true)).toEqual({});
  });
});
