import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarScreen, getReleaseCountLabel } from "./CalendarScreen";

const mocks = vi.hoisted(() => ({
  mode: "month" as "week" | "month",
  periodEventCount: 0,
  totalCount: 1,
  isReady: true,
  nextReleaseDate: null as Date | null,
  goToNextRelease: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("view=my"),
}));

vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "user" }, isLoading: false }),
}));

vi.mock("../../../widgets/Header", () => ({
  Header: () => null,
}));

vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({
    saved: [],
    savedCount: 0,
    isReady: mocks.isReady,
    isSavedLoaded: mocks.isReady,
    savedError: false,
    getListTypes: () => [],
  }),
}));

vi.mock("../components/CalendarMonthView", () => ({
  CalendarMonthView: () => <div>Grid</div>,
}));

vi.mock("../components/CalendarWeekView", () => ({
  CalendarWeekView: () => <div>Grid</div>,
}));

vi.mock("../hooks/useCalendarReleases", () => ({
  isSubscription: () => true,
  useCalendarReleases: () => ({
    mode: mocks.mode,
    setMode: vi.fn(),
    weekDays: [],
    monthWeeks: [],
    weekdayLabels: [],
    periodLabel: "Січень 2027",
    periodEventCount: mocks.periodEventCount,
    upcomingCount: 0,
    totalCount: mocks.totalCount,
    nextReleaseDate: mocks.nextReleaseDate,
    goToNextRelease: mocks.goToNextRelease,
    focusedKey: null,
    premieres: {},
    canShowHint:
      mocks.isReady && mocks.totalCount > 0 && mocks.periodEventCount === 0,
    isTodayInView: true,
    goPrev: vi.fn(),
    goNext: vi.fn(),
    goToday: vi.fn(),
    focusDay: vi.fn(),
  }),
}));

describe("getReleaseCountLabel", () => {
  it.each([
    [0, "релізів"],
    [1, "реліз"],
    [2, "релізи"],
    [5, "релізів"],
    [11, "релізів"],
    [12, "релізів"],
    [21, "реліз"],
    [22, "релізи"],
    [25, "релізів"],
    [111, "релізів"],
  ])("formats %i as %s", (count, expected) => {
    expect(getReleaseCountLabel(count)).toBe(expected);
  });
});

describe("CalendarScreen period summary", () => {
  beforeEach(() => {
    mocks.mode = "month";
    mocks.periodEventCount = 0;
  });

  it("uses the pluralized release word in month mode", () => {
    mocks.mode = "month";
    mocks.periodEventCount = 21;

    render(<CalendarScreen />);

    expect(screen.getByText("21 реліз у цьому періоді")).toBeInTheDocument();
  });

  it("uses the pluralized release word in week mode", () => {
    mocks.mode = "week";
    mocks.periodEventCount = 22;

    render(<CalendarScreen />);

    expect(screen.getByText("22 релізи у цьому періоді")).toBeInTheDocument();
  });
});

describe("CalendarScreen empty period", () => {
  beforeEach(() => {
    mocks.mode = "month";
    mocks.isReady = true;
    mocks.totalCount = 1;
    mocks.periodEventCount = 0;
    mocks.nextReleaseDate = new Date(2027, 8, 30);
    mocks.goToNextRelease.mockClear();
  });

  it.each(["month", "week"] as const)("keeps the %s grid visible", (mode) => {
    mocks.mode = mode;
    render(<CalendarScreen />);
    expect(screen.getByText("Найближчий реліз: 30 вересня 2027")).toBeInTheDocument();
    expect(screen.getByText("Grid")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Перейти" }));
    expect(mocks.goToNextRelease).toHaveBeenCalledTimes(1);
  });

  it("shows the fallback for past events", () => {
    mocks.nextReleaseDate = null;
    render(<CalendarScreen />);
    expect(screen.getByText("Попереду релізів поки немає")).toBeInTheDocument();
    expect(screen.queryByText(/Найближчий реліз|Перейти/)).toBeNull();
    expect(screen.getByText("Grid")).toBeInTheDocument();
  });

  it("hides hints while loading, globally empty or populated", () => {
    mocks.isReady = false;
    const { rerender } = render(<CalendarScreen />);
    const hint = /Найближчий реліз|Перейти|Попереду релізів/;
    expect(screen.getByText("Завантажуємо твій список…")).toBeInTheDocument();
    expect(screen.queryByText(hint)).toBeNull();
    mocks.isReady = true;
    mocks.totalCount = 0;
    mocks.nextReleaseDate = null;
    rerender(<CalendarScreen />);
    expect(screen.getByText("Календар поки порожній")).toBeInTheDocument();
    expect(screen.queryByText(hint)).toBeNull();
    mocks.totalCount = mocks.periodEventCount = 1;
    rerender(<CalendarScreen />);
    expect(screen.queryByText(hint)).toBeNull();
  });
});
