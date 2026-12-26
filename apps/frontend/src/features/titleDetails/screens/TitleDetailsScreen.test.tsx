import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TitleDetailsIntro } from "../components/TitleDetailsIntro";
import { TitleDetailsScreen } from "./TitleDetailsScreen";

const state = vi.hoisted(() => ({ isLoading: true }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("../hooks/useTitleDetails", () => ({
  useTitleDetails: () => ({
    details: null,
    isLoading: state.isLoading,
    error: state.isLoading ? null : "Не вдалося завантажити деталі.",
    toasts: [],
    recommendations: [],
    suggestions: [],
    metaRows: [],
    getListTypes: () => [],
  }),
}));
vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const intro = (
  <TitleDetailsIntro details={{ id: 7, mediaType: "movie", title: "Маяк" }} />
);
const skeleton = () => document.querySelector(".details-hero--skeleton");

describe("TitleDetailsScreen before its data", () => {
  afterEach(() => {
    state.isLoading = true;
  });

  it("shows the server words instead of the skeleton", () => {
    render(<TitleDetailsScreen initialContent={intro} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Маяк");
    expect(skeleton()).toBeNull();
    // No date, overview or year: no empty lines and no label without a value.
    expect(document.querySelector(".details-facts, .details-overview, .details-kicker")).toBeNull();
  });

  it("keeps the skeleton without them", () => {
    render(<TitleDetailsScreen />);
    expect(skeleton()).not.toBeNull();
  });

  it("drops them once loading has ended", () => {
    state.isLoading = false;
    render(<TitleDetailsScreen initialContent={intro} />);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });
});
