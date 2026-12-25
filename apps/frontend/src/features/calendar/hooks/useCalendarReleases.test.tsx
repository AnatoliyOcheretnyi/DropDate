import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedRelease } from "../../../shared/types/releases";
import { useCalendarReleases } from "./useCalendarReleases";

const mocks = vi.hoisted(() => ({
  saved: [] as SavedRelease[],
}));

vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({
    saved: mocks.saved,
    savedCount: mocks.saved.length,
    isReady: true,
  }),
}));

vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({
    user: null,
    accessToken: null,
  }),
}));

function makeRelease(
  overrides: Partial<SavedRelease> & Pick<SavedRelease, "id" | "title" | "nextRelease">
): SavedRelease {
  return {
    type: "movie",
    mediaType: "movie",
    source: "tmdb",
    status: "upcoming",
    listTypes: ["follow"],
    ...overrides,
  };
}

function renderCalendar() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useCalendarReleases(), { wrapper });
}

describe("useCalendarReleases monthly periodEventCount", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 15, 12, 0, 0));
    mocks.saved = [];
  });

  afterEach(() => {
    vi.useRealTimers();
    mocks.saved = [];
  });

  it("counts only releases matching both the selected month and year", () => {
    mocks.saved = [
      makeRelease({
        id: "tmdb:1:movie",
        tmdbId: 1,
        title: "January 2026 release",
        nextRelease: "2026-01-10T12:00:00Z",
      }),
      makeRelease({
        id: "tmdb:2:movie",
        tmdbId: 2,
        title: "January 2027 release A",
        nextRelease: "2027-01-05T12:00:00Z",
      }),
      makeRelease({
        id: "tmdb:3:movie",
        tmdbId: 3,
        title: "January 2027 release B",
        nextRelease: "2027-01-20T12:00:00Z",
      }),
      makeRelease({
        id: "tmdb:4:movie",
        tmdbId: 4,
        title: "February 2027 release",
        nextRelease: "2027-02-02T12:00:00Z",
      }),
    ];

    const { result } = renderCalendar();

    expect(result.current.mode).toBe("month");
    expect(result.current.periodEventCount).toBe(2);
    expect(result.current.totalCount).toBe(4);
  });

  it("updates the monthly count when navigating across months and years", () => {
    mocks.saved = [
      makeRelease({
        id: "tmdb:1:movie",
        tmdbId: 1,
        title: "January 2026 release",
        nextRelease: "2026-01-10T12:00:00Z",
      }),
      makeRelease({
        id: "tmdb:2:movie",
        tmdbId: 2,
        title: "January 2027 release",
        nextRelease: "2027-01-20T12:00:00Z",
      }),
    ];

    const { result } = renderCalendar();
    expect(result.current.periodEventCount).toBe(1);

    act(() => {
      result.current.goPrev();
    });
    // December 2026 has no releases
    expect(result.current.periodEventCount).toBe(0);

    for (let i = 0; i < 11; i += 1) {
      act(() => {
        result.current.goPrev();
      });
    }
    // January 2026 has 1 release (not counting January 2027)
    expect(result.current.anchor.getFullYear()).toBe(2026);
    expect(result.current.anchor.getMonth()).toBe(0);
    expect(result.current.periodEventCount).toBe(1);
  });

  it("keeps week mode counting events inside the visible week", () => {
    mocks.saved = [
      makeRelease({
        id: "tmdb:1:movie",
        tmdbId: 1,
        title: "January 2026 release",
        nextRelease: "2026-01-15T12:00:00Z",
      }),
      makeRelease({
        id: "tmdb:2:movie",
        tmdbId: 2,
        title: "This week release",
        nextRelease: "2027-01-15T12:00:00Z",
      }),
      makeRelease({
        id: "tmdb:3:movie",
        tmdbId: 3,
        title: "Later this month",
        nextRelease: "2027-01-25T12:00:00Z",
      }),
    ];

    const { result } = renderCalendar();

    act(() => {
      result.current.setMode("week");
    });

    expect(result.current.periodEventCount).toBe(1);
  });

  it.each(["month", "week"] as const)("jumps repeatedly in %s mode", (mode) => {
    mocks.saved = [28, 14, 15, 15].map((day, index) =>
      makeRelease({
        id: String(index),
        title: String(index),
        nextRelease: `2027-01-${day}T12:00:00`,
      })
    );
    const { result } = renderCalendar();
    act(() => result.current.setMode(mode));
    for (const move of [result.current.goPrev, result.current.goNext]) {
      act(() => {
        for (let step = 0; step < 12; step++) move();
      });
      expect(result.current.periodEventCount).toBe(0);
      expect(result.current.nextReleaseDate).toEqual(new Date(2027, 0, 15));
      act(() => result.current.goToNextRelease());
      expect(result.current.mode).toBe(mode);
      // January 14 still counts in the destination period even though it is past.
      expect(result.current.periodEventCount).toBe(mode === "month" ? 4 : 3);
    }
  });

  it("finds a future release in a neighboring month cell", () => {
    mocks.saved = [
      makeRelease({ id: "1", title: "April", nextRelease: "2027-04-01T12:00:00" }),
    ];
    const { result } = renderCalendar();
    act(() => {
      result.current.goNext();
      result.current.goNext();
    });
    expect(result.current.periodEventCount).toBe(0);
    expect(result.current.nextReleaseDate).toEqual(new Date(2027, 3, 1));
    act(() => result.current.goToNextRelease());
    expect(result.current.periodEventCount).toBe(1);
  });

  it("has no upcoming date with only past releases", () => {
    mocks.saved = [
      makeRelease({ id: "1", title: "Past", nextRelease: "2027-01-14T12:00:00" }),
    ];
    expect(renderCalendar().result.current.nextReleaseDate).toBeNull();
  });
});
