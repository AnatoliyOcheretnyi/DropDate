import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedRelease } from "../../../shared/types/releases";
import { SavedScreen } from "./SavedScreen";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  saved: [] as SavedRelease[],
  isStorageReady: true,
  followedPeople: [] as { personId: number }[],
  isPeopleLoading: false,
  peopleError: undefined as string | undefined,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: null, accessToken: null, isLoading: false }),
}));

vi.mock("../../people/hooks/useFollowedPeople", () => ({
  useFollowedPeople: () => ({
    people: mocks.followedPeople,
    isLoading: mocks.isPeopleLoading,
    error: mocks.peopleError,
  }),
}));

vi.mock("../../people/components/PeopleSection", () => ({
  PeopleSection: () => <div>Followed people</div>,
}));

vi.mock("../hooks/useSavedPage", () => ({
  useSavedPage: () => ({
    handleRefreshAllClick: vi.fn(),
    isRefreshing: false,
    isStorageReady: mocks.isStorageReady,
    refreshMessage: "",
    removeRelease: vi.fn(),
    saved: mocks.saved,
    savedCount: mocks.saved.length,
    setSuggestionLists: vi.fn(),
    updateListStats: vi.fn(),
  }),
}));

const sampleItem: SavedRelease = {
  id: "tmdb:101:movie",
  tmdbId: 101,
  mediaType: "movie",
  title: "Дюна",
  type: "movie",
  source: "tmdb",
  status: "upcoming",
  nextRelease: "2027-02-01",
  listTypes: ["watchlist"],
};

describe("SavedScreen empty library", () => {
  beforeEach(() => {
    mocks.push.mockClear();
    mocks.saved = [];
    mocks.isStorageReady = true;
    mocks.followedPeople = [];
    mocks.isPeopleLoading = false;
    mocks.peopleError = undefined;
  });

  it("hides stats, disabled refresh and switches when empty, showing only explanation and actions", () => {
    render(<SavedScreen />);

    expect(screen.getByText("Тут поки порожньо")).toBeInTheDocument();
    expect(
      screen.getByText(/Збережи перший фільм чи серіал/),
    ).toBeInTheDocument();

    expect(screen.queryByText("у списку")).toBeNull();
    expect(screen.queryByText("цього тижня")).toBeNull();
    expect(screen.queryByText("серіалів")).toBeNull();
    expect(screen.queryByRole("button", { name: /Оновити всі/ })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Розділи" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Знайти фільм чи серіал" }),
    );
    expect(mocks.push).toHaveBeenCalledWith("/search");

    expect(
      screen.getByRole("link", { name: "Подивитись прем'єри" }),
    ).toHaveAttribute("href", "/calendar?view=all");
  });

  it("keeps loading state free of zeros and empty CTAs before storage is ready", () => {
    mocks.isStorageReady = false;
    render(<SavedScreen />);

    expect(screen.queryByText("Тут поки порожньо")).toBeNull();
    expect(screen.queryByText("у списку")).toBeNull();
    expect(screen.queryByRole("button", { name: /Оновити всі/ })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Розділи" })).toBeNull();
  });

  it("restores stats, refresh button, switches and controls once a title is saved", () => {
    mocks.saved = [sampleItem];
    render(<SavedScreen />);

    expect(screen.getByText("у списку")).toBeInTheDocument();
    expect(screen.getByText("цього тижня")).toBeInTheDocument();
    expect(screen.getByText("серіалів")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Оновити всі/ }),
    ).toBeEnabled();
    expect(screen.getByRole("tablist", { name: "Розділи" })).toBeInTheDocument();
    expect(screen.getByText("Дюна")).toBeInTheDocument();
  });

  it("keeps the section switch when there are no saved titles but followed people exist", () => {
    mocks.followedPeople = [{ personId: 7 }];
    render(<SavedScreen />);

    expect(screen.getByRole("tablist", { name: "Розділи" })).toBeInTheDocument();
    expect(screen.getByText("Тут поки порожньо")).toBeInTheDocument();
  });

  it("keeps the section switch available while followed people are still loading", () => {
    mocks.isPeopleLoading = true;
    render(<SavedScreen />);

    expect(screen.getByRole("tablist", { name: "Розділи" })).toBeInTheDocument();
    expect(screen.queryByText("у списку")).toBeNull();
    expect(screen.queryByRole("button", { name: /Оновити всі/ })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Люди/ }));
    expect(screen.getByText("Followed people")).toBeInTheDocument();
  });

  it("keeps the section switch available when loading followed people failed", () => {
    mocks.peopleError = "temporarily unavailable";
    render(<SavedScreen />);

    expect(screen.getByRole("tablist", { name: "Розділи" })).toBeInTheDocument();
    expect(screen.queryByText("у списку")).toBeNull();
    expect(screen.queryByRole("button", { name: /Оновити всі/ })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Люди/ }));
    expect(screen.getByText("Followed people")).toBeInTheDocument();
  });
});
