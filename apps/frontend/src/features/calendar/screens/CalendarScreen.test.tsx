import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarScreen, getReleaseCountLabel } from "./CalendarScreen";

const mocks = vi.hoisted(() => ({
  mode: "month" as "week" | "month",
  periodEventCount: 0,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("../../../widgets/Header", () => ({
  Header: () => null,
}));

vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ savedCount: 0 }),
}));

vi.mock("../components/CalendarMonthView", () => ({
  CalendarMonthView: () => null,
}));

vi.mock("../components/CalendarWeekView", () => ({
  CalendarWeekView: () => null,
}));

vi.mock("../hooks/useCalendarReleases", () => ({
  useCalendarReleases: () => ({
    mode: mocks.mode,
    setMode: vi.fn(),
    weekDays: [],
    monthWeeks: [],
    weekdayLabels: [],
    periodLabel: "Січень 2027",
    periodEventCount: mocks.periodEventCount,
    upcomingCount: 0,
    totalCount: 0,
    isReady: true,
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
