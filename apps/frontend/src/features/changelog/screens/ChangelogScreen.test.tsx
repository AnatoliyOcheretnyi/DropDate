import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { changelogEntries } from "../data/releases";
import { ChangelogScreen } from "./ChangelogScreen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ savedCount: 0 }),
}));

describe("ChangelogScreen", () => {
  it("uses human-friendly title without Frontend/Backend split or server version badges", () => {
    const { container } = render(<ChangelogScreen />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Що нового" })
    ).toBeInTheDocument();
    expect(screen.queryByText(/Changelog DropDate/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Frontend")).not.toBeInTheDocument();
    expect(screen.queryByText("Backend")).not.toBeInTheDocument();
    expect(screen.queryByText(/^(Frontend|Backend)\s+\d/i)).not.toBeInTheDocument();
    expect(container.querySelector(".changelog-card__versions")).toBeNull();
  });

  it("opens only the latest 3 releases and collapses the rest with details", () => {
    const { container } = render(<ChangelogScreen />);
    const cards = Array.from(container.querySelectorAll("details.changelog-card"));

    expect(cards).toHaveLength(changelogEntries.length);
    cards.forEach((card, index) => {
      if (index < 3) {
        expect(card).toHaveAttribute("open");
      } else {
        expect(card).not.toHaveAttribute("open");
      }
    });
  });

  it("merges frontend and backend items into a single list inside each release", () => {
    const { container } = render(<ChangelogScreen />);
    const firstCard = container.querySelector("details.changelog-card");
    const firstEntry = changelogEntries[0];

    expect(firstCard?.querySelectorAll("ul")).toHaveLength(1);
    expect(firstCard?.querySelectorAll("li")).toHaveLength(
      firstEntry.frontend.length + firstEntry.backend.length
    );
    expect(screen.getByText(firstEntry.frontend[0])).toBeInTheDocument();
    expect(screen.getByText(firstEntry.backend[0])).toBeInTheDocument();
  });

  it("lets the user expand a collapsed release", () => {
    const { container } = render(<ChangelogScreen />);
    const cards = Array.from(container.querySelectorAll("details.changelog-card"));
    const fourthCard = cards[3] as HTMLDetailsElement;
    const summary = fourthCard.querySelector("summary");

    expect(fourthCard.open).toBe(false);
    if (summary) {
      fireEvent.click(summary);
    }
    expect(fourthCard.open).toBe(true);
  });
});
