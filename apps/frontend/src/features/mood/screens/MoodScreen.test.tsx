import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MoodScreen } from "./MoodScreen";

const session = vi.hoisted(() => ({ status: "config" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../../widgets/Header", () => ({ Header: () => null }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ accessToken: null }),
}));
vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ saved: [] }),
}));
vi.mock("../hooks/useMoodSession", () => ({
  useMoodSession: () => ({ status: session.status, picks: [], answers: {} }),
}));
// Who it is shown to is the component's own rule, tested beside it.
vi.mock("../../home/components/TastePicker", () => ({
  TastePicker: () => <p>вибір улюблених</p>,
}));

describe("mood page", () => {
  it("shows the picker above the moods, on the start screen only", () => {
    const view = render(<MoodScreen />);
    const picker = screen.getByText("вибір улюблених");
    expect(
      picker.compareDocumentPosition(screen.getByRole("heading", { level: 1 })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    for (const status of ["loading", "asking", "results", "empty", "error"]) {
      session.status = status;
      view.rerender(<MoodScreen />);
      expect(screen.queryByText("вибір улюблених")).toBeNull();
    }
  });
});
