import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GamesHubScreen } from "./GamesHubScreen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const session = vi.hoisted(() => ({ guest: false, isLoading: false }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () =>
    session.guest
      ? { user: null, accessToken: null, isLoading: session.isLoading }
      : { user: { id: "me" }, accessToken: "token", isLoading: false },
  fetchWithAuth: (url: string, init?: RequestInit) => fetch(url, init),
}));
vi.mock("../../friends/hooks/useFriends", () => ({
  useFriends: () => ({ friends: [{ user: { id: "anna", username: "anna.kino" } }], isLoading: false }),
}));
vi.mock("../../saved/hooks/useSavedReleases", () => ({ useSavedReleases: () => ({ saved: [] }) }));
vi.mock("../hooks/useGamePosters", () => ({ useGamePosters: () => ({ backdrop: undefined, sliceFor: () => [] }) }));
vi.mock("../hooks/useGameStats", () => ({ useAllGameStats: () => ({}) }));
vi.mock("../components/GameShell", () => ({ GameShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
const cards = vi.hoisted(() => [] as { title: string; meta: string }[]);
vi.mock("../components/GameHubCard", () => ({
  GameHubCard: (props: { title: string; meta: string; description: string; time: string }) => {
    cards.push(props);
    return <p>{props.title}</p>;
  },
}));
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

describe("games hub order", () => {
  it.each(["timer", "visibility"])("drops yesterday's result after 00:00 UTC (%s)", async (way) => {
    vi.useFakeTimers({ now: new Date("2027-01-01T23:59:50Z") });
    const card = {
      tmdbId: 7,
      mediaType: "movie",
      title: "Амелі",
      year: "2001",
      releaseDate: "2001-04-25",
      backdropUrl: "https://image.tmdb.org/t/p/w780/abc.jpg",
      genres: ["Комедія"],
    };
    const round = { day: "2027-01-01", card, guesses: [{ tmdbId: 7, title: "Амелі" }], status: "won" };
    localStorage.setItem("dropdate.games.frame.v1", JSON.stringify({ version: 1, round }));
    const meta = () => cards.filter((item) => item.title === "Кадр дня").at(-1)?.meta;
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <GamesHubScreen />
      </QueryClientProvider>,
    );
    try {
      expect(meta()).toBe("1/6");
      if (way === "timer") {
        act(() => void vi.advanceTimersByTime(12_000));
      } else {
        // Timers of a sleeping tab have not fired; only the clock has moved.
        vi.setSystemTime(new Date("2027-01-02T09:00:00Z"));
        fireEvent(document, new Event("visibilitychange"));
      }
      expect(meta()).toBe("Ще не грав");
    } finally {
      view.unmount();
      localStorage.clear();
      vi.useRealTimers();
    }
  });

  it("puts the film of the day first", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <GamesHubScreen />
      </QueryClientProvider>,
    );
    expect(cards[0]).toMatchObject({ title: "Кадр дня", meta: "Ще не грав" });
  });

  it.each([
    ["playing", "Не завершено"],
    ["won", "1/6"],
    ["lost", "X/6"],
  ] as const)("shows today's %s round on the card without the film title", async (status, meta) => {
    const guess = { tmdbId: status === "won" ? 7 : 8, title: "Спроба" };
    localStorage.setItem(
      "dropdate.games.frame.v1",
      JSON.stringify({
        version: 1,
        round: {
          day: new Date().toISOString().slice(0, 10),
          card: {
            tmdbId: 7,
            mediaType: "movie",
            title: "Амелі",
            year: "2001",
            releaseDate: "2001-04-25",
            backdropUrl: "https://image.tmdb.org/t/p/w780/abc.jpg",
            genres: ["Комедія"],
          },
          guesses: [guess],
          status,
        },
      }),
    );
    cards.length = 0;
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <GamesHubScreen />
      </QueryClientProvider>,
    );
    await vi.waitFor(() => expect(cards.filter((card) => card.title === "Кадр дня").at(-1)?.meta).toBe(meta));
    expect(JSON.stringify(cards)).not.toContain("Амелі");
    // Another tab clears or changes the round.
    localStorage.clear();
    fireEvent(window, new StorageEvent("storage"));
    await vi.waitFor(() =>
      expect(cards.filter((card) => card.title === "Кадр дня").at(-1)?.meta).toBe("Ще не грав"),
    );
    view.unmount();
    localStorage.clear();
  });
});

describe("games hub sections", () => {
  const show = () => {
    cards.length = 0;
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <GamesHubScreen />
      </QueryClientProvider>,
    );
  };
  const metaOfFriendGame = () => cards.filter((card) => card.title === "Смак друга").at(-1)?.meta;

  it.each([
    ["a guest", true, false, "Потрібен акаунт"],
    ["a session being restored", true, true, "Ще не грав"],
    ["an account", false, false, "Ще не грав"],
  ])("splits the games for %s", (_, guest, isLoading, meta) => {
    session.guest = guest;
    session.isLoading = isLoading;
    const view = show();
    const now = within(screen.getByRole("region", { name: "Грай одразу" }));
    const friends = within(screen.getByRole("region", { name: "З друзями" }));
    expect(now.getAllByRole("paragraph").map((node) => node.textContent)).toEqual([
      "Акаунт не потрібен.",
      "Кадр дня",
      "Люди кіно",
      "Кіноакінатор",
      "Кіночас",
      "Вгадай за кадром",
      "Колесо вечора",
    ]);
    expect(friends.getByText("Смак друга")).toBeInTheDocument();
    expect(friends.queryByText("Кадр дня")).toBeNull();
    expect(metaOfFriendGame()).toBe(meta);
    for (const card of cards as unknown as { description: string; time: string }[]) {
      expect(card.description).not.toBe("");
      expect(card.time).toMatch(/^≈ \d хв$/);
    }
    expect(screen.queryByText(/Увійди, щоб зберігати рекорди/) !== null).toBe(guest && !isLoading);
    view.unmount();
    session.guest = false;
    session.isLoading = false;
  });
});
