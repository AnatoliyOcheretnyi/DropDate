import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TimelineEntry } from "../hooks/usePersonDetails";
import { PersonTimeline } from "./PersonTimeline";

vi.mock("../../../shared/ui/CoverImage", () => ({
  CoverImage: ({ alt }: { alt: string }) => <img alt={alt} />,
}));

vi.mock("../../../shared/ui/MovieCardSurface", () => ({
  MovieCardSurface: ({
    title,
    children,
    onActivate,
  }: {
    title: string;
    children: ReactNode;
    onActivate: () => void;
  }) => (
    <button type="button" aria-label={title} onClick={onActivate}>
      {children}
    </button>
  ),
}));

vi.mock("../../titleDetails/components/Reveal", () => ({
  Reveal: ({
    children,
    className,
  }: {
    children: ReactNode;
    className?: string;
  }) => <div className={className}>{children}</div>,
}));

function makeEntries(count: number): TimelineEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `movie:${index + 1}`,
    tmdbId: index + 1,
    mediaType: "movie",
    title: `Фільм ${index + 1}`,
    year: String(2026 - index),
    yearNum: 2026 - index,
    roles: ["Актор"],
  }));
}

function mockViewport(isMobile: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: isMobile && query === "(max-width: 640px)",
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
}

describe("PersonTimeline", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders nothing when entries are empty", () => {
    mockViewport(true);
    const { container } = render(
      <PersonTimeline entries={[]} onSelect={vi.fn()} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows first 20 items and a show-all button on mobile when there are more than 20", () => {
    mockViewport(true);
    render(<PersonTimeline entries={makeEntries(25)} onSelect={vi.fn()} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    const button = screen.getByRole("button", { name: "Показати всі (25)" });
    expect(button).toBeInTheDocument();

    fireEvent.click(button);
    expect(screen.getAllByRole("listitem")).toHaveLength(25);
    expect(
      screen.queryByRole("button", { name: /Показати всі/ })
    ).not.toBeInTheDocument();
  });

  it("shows all items without a button on mobile when there are 20 or fewer", () => {
    mockViewport(true);
    render(<PersonTimeline entries={makeEntries(20)} onSelect={vi.fn()} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    expect(
      screen.queryByRole("button", { name: /Показати всі/ })
    ).not.toBeInTheDocument();
  });

  it("shows all items without a button on desktop", () => {
    mockViewport(false);
    render(<PersonTimeline entries={makeEntries(25)} onSelect={vi.fn()} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(25);
    expect(
      screen.queryByRole("button", { name: /Показати всі/ })
    ).not.toBeInTheDocument();
  });
});
