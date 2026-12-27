import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GamesHubScreen } from "./GamesHubScreen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "me" }, accessToken: "token" }),
  fetchWithAuth: (url: string, init?: RequestInit) => fetch(url, init),
}));
vi.mock("../../friends/hooks/useFriends", () => ({
  useFriends: () => ({ friends: [{ user: { id: "anna", username: "anna.kino" } }], isLoading: false }),
}));
vi.mock("../../saved/hooks/useSavedReleases", () => ({ useSavedReleases: () => ({ saved: [] }) }));
vi.mock("../hooks/useGamePosters", () => ({ useGamePosters: () => ({ backdrop: undefined, sliceFor: () => [] }) }));
vi.mock("../hooks/useGameStats", () => ({ useAllGameStats: () => ({}) }));
vi.mock("../components/GameShell", () => ({ GameShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../components/GameHubCard", () => ({ GameHubCard: () => null }));
vi.mock("../components/DailyBanner", () => ({ DailyBanner: () => null }));
vi.mock("../components/GameLeaderboard", () => ({ GameLeaderboard: () => null }));
vi.mock("../../profile/components/StatRow", () => ({ StatRow: () => null }));

describe("games hub duels", () => {
  it("lists a new duel as my turn without a reload", async () => {
    const duels: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (url !== "/api/games/challenges") return new Response("{}");
      if (init?.method !== "POST") return new Response(JSON.stringify({ items: duels }));
      duels.push({ id: "new", creatorId: "me", opponentId: "anna", gameId: "release_date", seed: 3 });
      return new Response(JSON.stringify({ id: "new", seed: 3 }));
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <GamesHubScreen />
      </QueryClientProvider>,
    );
    await screen.findByText("Дуелей ще немає — створи першу.");

    fireEvent.click(screen.getByRole("button", { name: /@anna\.kino/ }));
    fireEvent.click(screen.getByRole("button", { name: "Створити виклик →" }));

    expect(await screen.findByRole("button", { name: /Твій хід.*Зіграти/ })).toBeInTheDocument();
    expect(await screen.findByText("Виклик створено. Твій хід.")).toHaveAttribute("role", "status");
    expect(screen.queryByRole("button", { name: /Грати свій раунд/ })).toBeNull();
  });

  it.each([502, "network"])("says a duel was not created (%s) and keeps the choice", async (kind) => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (init?.method !== "POST") return new Response(JSON.stringify({ items: [] }));
      if (kind === "network") throw new TypeError("Failed to fetch");
      return new Response("{}", { status: 502 });
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <GamesHubScreen />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /@anna\.kino/ }));
    fireEvent.click(screen.getByRole("button", { name: "Створити виклик →" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося створити виклик. Спробуй ще раз.");
    expect(screen.getByRole("button", { name: /@anna\.kino/ })).toHaveAttribute("aria-pressed", "true");
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });
});
