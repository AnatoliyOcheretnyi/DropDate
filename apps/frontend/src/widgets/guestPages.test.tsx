import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeScreen } from "../features/bridge/BridgeScreen";
import { FriendsScreen } from "../features/friends/screens/FriendsScreen";
import { FriendTasteScreen } from "../features/games/screens/FriendTasteScreen";
import { ProfileScreen } from "../features/profile/screens/ProfileScreen";
import {
  GUEST_SAVES_KEY,
  queueGuestSave,
  useGuestSaves,
} from "../features/saved/store/guestSaves";

const auth = vi.hoisted(() => ({
  value: {} as { user: unknown; accessToken: string | null; isLoading: boolean },
}));

vi.mock("../shared/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("../shared/state/auth", () => ({
  useAuth: () => auth.value,
  fetchWithAuth: (url: string, init?: RequestInit) => fetch(url, init),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("tab=people"),
}));
vi.mock("./AuthModal", () => ({
  AuthModal: ({ initialMode, reason }: { initialMode: string; reason?: string }) => (
    <div role="dialog">{`${initialMode}:${reason ?? "-"}`}</div>
  ),
}));
vi.mock("./Header", () => ({ Header: () => null }));
vi.mock("./AppPageShell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../features/games/components/GameShell", () => ({
  GameShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../features/friends/hooks/useFriends", () => ({
  useFriends: () => ({ friends: [], incoming: [], outgoing: [], isLoading: false }),
}));
vi.mock("../features/friends/hooks/useFriendSearch", () => ({
  useFriendSearch: () => ({ query: "", results: [], setQuery: vi.fn() }),
}));
vi.mock("../features/friends/components/FriendSearchBar", () => ({ FriendSearchBar: () => null }));
vi.mock("../features/people/hooks/useFollowedPeople", () => ({
  useFollowedPeople: () => ({ people: [] }),
}));
vi.mock("../features/people/components/PeopleSection", () => ({ PeopleSection: () => <p>люди</p> }));

const guest = { user: null, accessToken: null, isLoading: false };
const restoring = { user: null, accessToken: null, isLoading: true };
const signedIn = {
  user: { id: "me", email: "me@example.com", username: "anatoliy", isSuperuser: false },
  accessToken: "token",
  isLoading: false,
};

const show = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>,
  );

// As an earlier version wrote it: no poster and none of the later fields.
const entry = (tmdbId: number, title: string) => ({
  tmdbId,
  mediaType: "movie",
  title,
  status: "released",
  nextRelease: "",
  listTypes: ["watchlist"],
  at: Date.now() - (1000 - tmdbId),
});
const store = (items: unknown[], owner?: string) =>
  localStorage.setItem(GUEST_SAVES_KEY, JSON.stringify({ v: 1, items, owner }));

let calls: string[] = [];
beforeEach(() => {
  auth.value = guest;
  calls = [];
  localStorage.clear();
  useGuestSaves.setState({ items: [], owner: undefined, isRead: false, limitReached: false });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ items: [] }));
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const opens = (name: string, expected: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  expect(screen.getByRole("dialog")).toHaveTextContent(expected);
};

describe("profile for a guest", () => {
  it("explains the account without zeros, tabs or achievements, on any tab", async () => {
    const view = show(<ProfileScreen />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Профіль з’явиться з акаунтом");
    expect(within(view.container.querySelector(".guest-state__card")!).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(view.container.querySelector(".stat-row")).toBeNull();
    expect(screen.queryByText("люди")).toBeNull();
    expect(await screen.findByRole("link", { name: "Знайти фільм чи серіал" })).toHaveAttribute("href", "/search");
    opens("Створити акаунт", "register:-");
    cleanup();
    show(<ProfileScreen />);
    opens("Увійти", "login:-");
  });

  it("lists one save and one added while the page is open", async () => {
    store([entry(1, "Амелі")]);
    show(<ProfileScreen />);
    expect(await screen.findByRole("link", { name: /Амелі/ })).toHaveAttribute("href", "/title/movie/1");
    act(() => {
      queueGuestSave({ tmdbId: 2, mediaType: "tv", title: "Пітьма", status: "released", nextRelease: "" }, ["follow"]);
    });
    expect(screen.getByRole("link", { name: /Пітьма/ })).toHaveAttribute("href", "/title/tv/2");
  });

  it("shows the latest six of many and leads to the whole list", async () => {
    store(Array.from({ length: 9 }, (_, i) => entry(i + 1, `Фільм ${i + 1}`)));
    const view = show(<ProfileScreen />);
    expect(await screen.findByRole("link", { name: "Мій список →" })).toHaveAttribute("href", "/saved");
    const titles = [...view.container.querySelectorAll(".guest-saved li strong")].map((node) => node.textContent);
    expect(titles).toEqual([9, 8, 7, 6, 5, 4].map((i) => `Фільм ${i}`));
  });

  it("does not show what already belongs to an account", async () => {
    store([entry(1, "Амелі")], "someone");
    show(<ProfileScreen />);
    expect(await screen.findByRole("link", { name: "Знайти фільм чи серіал" })).toBeInTheDocument();
    expect(screen.queryByText("Амелі")).toBeNull();
  });

  it("waits while the session is being restored", () => {
    auth.value = restoring;
    show(<ProfileScreen />);
    expect(screen.getByRole("status")).toHaveTextContent("Завантажуємо профіль…");
    expect(screen.queryByRole("button", { name: "Створити акаунт" })).toBeNull();
    expect(screen.queryByText("у списку")).toBeNull();
  });

  it("keeps the counters, tabs and settings of an account", () => {
    auth.value = signedIn;
    show(<ProfileScreen />);
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.getByText("у списку")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Налаштування профілю" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Створити акаунт" })).toBeNull();
  });
});

describe("friends for a guest", () => {
  it("follows the profile pattern and asks the server nothing", async () => {
    store([entry(1, "Амелі")]);
    const view = show(<FriendsScreen />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Друзі з’являться з акаунтом");
    expect(within(view.container.querySelector(".guest-state__card")!).getAllByRole("listitem")).toHaveLength(3);
    expect(await screen.findByRole("link", { name: /Амелі/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByText("Приєднатися")).toBeNull();
    opens("Створити акаунт", "register:friends");
    expect(calls).toEqual([]);
  });

  it("takes no room for an empty list", () => {
    show(<FriendsScreen />);
    expect(screen.queryByText("Збережено в цьому браузері")).toBeNull();
    opens("Увійти", "login:friends");
  });

  it("shows no guest invitation while the session is being restored", () => {
    auth.value = restoring;
    show(<FriendsScreen />);
    expect(screen.queryByRole("button", { name: "Створити акаунт" })).toBeNull();
    expect(screen.getByRole("button", { name: "Знайти друга" })).toBeDisabled();
  });

  it("keeps the hub of an account", () => {
    auth.value = signedIn;
    show(<FriendsScreen />);
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "Знайти друга" })[0]).toBeEnabled();
  });
});

describe("friend taste for a guest", () => {
  it("says it takes two accounts and offers the closest game without one", () => {
    show(<FriendTasteScreen />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Це гра для двох");
    expect(screen.getByText(/акаунти потрібні обом/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Грати без акаунта" })).toHaveAttribute("href", "/games/battle?mode=rating");
    opens("Створити акаунт", "register:play");
  });

  it("waits while the session is being restored", () => {
    auth.value = restoring;
    show(<FriendTasteScreen />);
    expect(screen.getByText("Завантажуємо друзів…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Увійти" })).toBeNull();
  });

  it("still asks an account without friends to add one", () => {
    auth.value = signedIn;
    show(<FriendTasteScreen />);
    expect(screen.getByRole("button", { name: "Додати друга →" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Грати без акаунта" })).toBeNull();
  });
});

describe("cultural bridge for a guest", () => {
  it("gives one example and a first action instead of dead controls", () => {
    show(<BridgeScreen />);
    expect(screen.getByRole("heading", { level: 2, name: "Як це працює" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Відкрити «Паразитів»" })).toHaveAttribute("href", "/title/movie/496243");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByText(/Не випадковість/)).toBeNull();
    opens("Створити акаунт", "register:-");
    expect(calls).toEqual([]);
  });

  it("waits while the session is being restored", () => {
    auth.value = restoring;
    show(<BridgeScreen />);
    expect(screen.getByRole("status")).toHaveTextContent("Завантажуємо…");
    expect(screen.queryByRole("link", { name: "Відкрити «Паразитів»" })).toBeNull();
  });

  it("keeps the explanation and controls of an account", async () => {
    auth.value = signedIn;
    show(<BridgeScreen />);
    expect(screen.getByRole("slider")).toBeInTheDocument();
    expect(screen.getByText(/Не випадковість/)).toBeInTheDocument();
    await vi.waitFor(() => expect(calls.some((url) => url.startsWith("/api/bridge?"))).toBe(true));
  });
});
