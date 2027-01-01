import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeScreen } from "./HomeScreen";

const auth = { user: null as { id: string } | null, isLoading: true };
const accountHooks = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../../shared/state/auth", () => ({ useAuth: () => auth }));
vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ saved: [], getListTypes: () => [] }),
}));
vi.mock("../components/GuestHome", () => ({
  GuestHome: () => <p>guest home</p>,
}));
vi.mock("../hooks/useRecommendations", () => ({
  useRecommendations: () => (accountHooks(), { itemsWithReasons: [] }),
}));
vi.mock("../hooks/useDailyPick", () => ({ useDailyPick: () => ({}) }));
vi.mock("../hooks/useHomeSections", () => ({ useHomeSections: () => ({}) }));
vi.mock("../components/HomeHero", () => ({ HomeHero: () => <p>account home</p> }));
vi.mock("../components/TopTen", () => ({ TopTen: () => null }));
vi.mock("../components/TonightPicker", () => ({ TonightPicker: () => null }));
vi.mock("../components/ContinueWatching", () => ({ ContinueWatching: () => null }));
vi.mock("../components/PersonalCollection", () => ({ PersonalCollection: () => null }));
vi.mock("../components/DiscoverySection", () => ({ DiscoverySection: () => null }));
vi.mock("../components/HomeCalendar", () => ({ HomeCalendar: () => null }));
vi.mock("../components/UpcomingRail", () => ({ UpcomingRail: () => null }));
vi.mock("../components/NewReleases", () => ({ NewReleases: () => null }));
vi.mock("../components/TasteChips", () => ({ TasteChips: () => null }));
vi.mock("../components/TasteOnboarding", () => ({ HomeTasteSurvey: () => null }));

const sections = { upcoming: [], popularMovies: [], popularSeries: [], topRated: [] };
const tree = () => <HomeScreen sections={sections} description="Опис сайту" />;
const heading = () => screen.queryByRole("heading", { level: 1 })?.textContent;

beforeEach(() => {
  Object.assign(auth, { user: null, isLoading: true });
  accountHooks.mockClear();
});

describe("HomeScreen", () => {
  it("shows neither home page while the session is restored", () => {
    render(tree());
    expect(screen.getByRole("status").textContent).toBe("Завантажуємо головну…");
    expect(screen.getByText("Опис сайту")).toBeTruthy();
    expect(screen.queryByText(/guest home|account home/)).toBeNull();
    expect(accountHooks).not.toHaveBeenCalled();
  });

  it("gives a guest the guest page, without the account's requests", () => {
    auth.isLoading = false;
    render(tree());
    expect(screen.getByText("guest home")).toBeTruthy();
    expect(screen.queryByText("account home")).toBeNull();
    // The guest page brings its own.
    expect(heading()).toBeUndefined();
    expect(accountHooks).not.toHaveBeenCalled();
  });

  it("gives an account its page, and keeps focus after sign-out", () => {
    Object.assign(auth, { user: { id: "u1" }, isLoading: false });
    const { rerender } = render(tree());
    expect(screen.getByText("account home")).toBeTruthy();
    expect(screen.queryByText("guest home")).toBeNull();
    expect(heading()).toBe("DropDate — дати виходу фільмів і серіалів");
    expect(document.activeElement).toBe(document.body);
    auth.user = null;
    act(() => rerender(tree()));
    expect(screen.getByText("guest home")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });
});
