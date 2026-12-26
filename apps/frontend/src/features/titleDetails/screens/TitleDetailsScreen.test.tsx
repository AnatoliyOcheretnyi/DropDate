import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TitleDetailsIntro } from "../components/TitleDetailsIntro";
import { TitleDetailsScreen } from "./TitleDetailsScreen";
import { CastSlider } from "../components/CastSlider";
import { TitleDetailsHero } from "../components/TitleDetailsHero";

vi.mock("../components/TrackingStatus", () => ({ TrackingStatus: () => null }));
vi.mock("../../../shared/ui/SavedListStatusBar", () => ({ SavedListStatusBar: () => null }));

const recommendations = [
  { id: 8, mediaType: "movie", title: "Маяк".repeat(60) },
  { id: 8, mediaType: "tv", title: "Маяк" },
];
const state = vi.hoisted(() => ({
  isLoading: true,
  showRecommendations: false,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("../hooks/useTitleDetails", () => ({
  useTitleDetails: () => ({
    details: null,
    isLoading: state.isLoading,
    error: state.isLoading ? null : "Не вдалося завантажити деталі.",
    toasts: [],
    recommendations: state.showRecommendations ? recommendations : [],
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
    state.showRecommendations = false;
  });

  it("shows the server words instead of the skeleton", () => {
    render(<TitleDetailsScreen initialContent={intro} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Маяк");
    expect(skeleton()).toBeNull();
    // No date, overview or year: no empty lines and no label without a value.
    expect(document.querySelector(".details-facts, .details-overview, .details-kicker")).toBeNull();
  });

  it("links both media types independently of preview controls", () => {
    state.showRecommendations = true;
    render(<TitleDetailsScreen />);
    for (const item of recommendations) {
      const link = screen.getByRole("link", { name: item.title });
      expect(link).toHaveAttribute("href", `/title/${item.mediaType}/8`);
      expect(link.tabIndex).toBe(0);
      expect(link.querySelector("button")).toBeNull();
      const info = screen.getByRole("button", { name: `Опис: ${item.title}` });
      expect(info.closest("a")).toBeNull();
      expect(link.closest('[role="button"]')).toBeNull();
    }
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

it("keeps the role of a person who both acts and directs", () => {
  const person = { tmdbId: 19, name: "Олена Коваль" };
  render(
    <>
      <TitleDetailsHero
        details={{ id: 7, mediaType: "movie", title: "Маяк", directors: [person] }}
        currentListTypes={[]}
        currentRelease={null}
        releaseStatus={null}
        onBack={vi.fn()}
        onListChange={vi.fn()}
        formatDate={() => ""}
        yearFromDate={() => ""}
      />
      <CastSlider cast={[{ ...person, character: "Анна" }]} />
    </>,
  );
  const links = screen.getAllByRole("link", { name: /Олена Коваль/ });
  expect(links).toHaveLength(2);
  expect(links[0]).toHaveAttribute("href", "/person/19?role=director");
  expect(links[1]).toHaveAttribute("href", "/person/19?role=actor");
  expect(document.querySelector("a button, button a")).toBeNull();
});
