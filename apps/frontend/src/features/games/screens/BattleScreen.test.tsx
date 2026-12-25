import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { BattleScreen } from "./BattleScreen";

const nav = vi.hoisted(() => ({ params: "", push: vi.fn() }));
const session = vi.hoisted(() => ({ user: { id: "me" } as { id: string } | null, isLoading: false }));
const api = vi.hoisted(() => ({ fetchWithAuth: vi.fn(), questions: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => new URLSearchParams(nav.params),
}));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: session.user, accessToken: session.user ? "token" : null, isLoading: session.isLoading }),
  fetchWithAuth: api.fetchWithAuth,
}));
vi.mock("../api/games", () => ({ fetchGameQuestions: api.questions }));
vi.mock("../components/GameShell", () => ({ GameShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../components/GameQuestionCard", () => ({
  GameQuestionCard: ({ card, onSelect }: { card: { title: string }; onSelect: () => void }) => (
    <button type="button" onClick={onSelect}>{card.title}</button>
  ),
}));
vi.mock("../components/GameRevealPanel", () => ({
  GameRevealPanel: ({ onNext }: { onNext: () => void }) => <button type="button" onClick={onNext}>Далі</button>,
}));
vi.mock("../components/GameFinds", () => ({ GameFinds: () => null }));
vi.mock("../components/Confetti", () => ({ Confetti: () => null }));
vi.mock("../../../widgets/AuthModal", () => ({ AuthModal: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div>auth modal</div> : null) }));
vi.mock("../../saved/hooks/useSavedReleases", () => ({ useSavedReleases: () => ({ getListTypes: () => [], toggleListType: vi.fn() }) }));
vi.mock("../hooks/useGameStats", () => ({ useGameStats: () => ({ record: vi.fn() }) }));

type Duel = Record<string, unknown>;
const duel = (extra: Duel = {}): Duel => ({ id: "c1", creatorId: "friend", opponentId: "me", gameId: "rating", seed: 77, ...extra });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let duels: Duel[];
let post: () => Promise<Response>;

const posts = () => api.fetchWithAuth.mock.calls.filter(([, init]) => init?.method === "POST");
const sentBodies = () => posts().map(([, init]) => JSON.parse(init.body as string));

function setup(params = "challenge=c1&mode=release_date&seed=1&daily=1&format=survival") {
  nav.params = params;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <BattleScreen />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { client, view, rerender: () => view.rerender(tree()) };
}

async function playRound() {
  await screen.findByRole("button", { name: "Left 1" });
  for (let i = 1; i <= 10; i += 1) {
    fireEvent.click(screen.getByRole("button", { name: `Left ${i}` }));
    fireEvent.click(screen.getByRole("button", { name: "Далі" }));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  session.user = { id: "me" };
  session.isLoading = false;
  duels = [duel()];
  post = async () => json({ status: "submitted" });
  api.fetchWithAuth.mockImplementation(async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? post() : json({ items: duels }),
  );
  api.questions.mockImplementation(async () =>
    Array.from({ length: 10 }, (_, i) => ({
      id: `q${i + 1}`,
      mode: "rating",
      prompt: "",
      left: { tmdbId: i * 2 + 1, mediaType: "movie", title: `Left ${i + 1}` },
      right: { tmdbId: i * 2 + 2, mediaType: "movie", title: `Right ${i + 1}` },
      answer: "left",
    })),
  );
});

describe("duel round", () => {
  it("plays the server's game and seed once and leads back to the duels", async () => {
    const { client } = setup();
    await playRound();

    expect(await screen.findByText("Рахунок надіслано.")).toBeInTheDocument();
    expect(api.questions).toHaveBeenCalledTimes(1);
    expect(api.questions).toHaveBeenCalledWith("rating", 10, expect.objectContaining({ seed: "77", daily: false }));
    expect(sentBodies()).toEqual([{ challengeId: "c1", score: 10 }]);
    expect(posts()[0][2]).toBe("me");
    expect(screen.queryByRole("button", { name: "Зіграти ще" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "До дуелей" }));
    expect(nav.push).toHaveBeenCalledWith("/games#duels");
    await waitFor(() => expect(client.isFetching()).toBe(0));
    // The list was refetched without the score; the finished screen stays.
    expect(screen.getByText("Рахунок надіслано.")).toBeInTheDocument();
  });

  it("does not replay a played round, including a score of 0", async () => {
    duels = [duel({ opponentScore: 0 })];
    setup();

    const heading = await screen.findByRole("heading", { name: "Цей раунд уже зіграно" });
    expect(heading).toHaveFocus();
    expect(screen.getByText("Твій рахунок: 0 із 10.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "До дуелей" }));
    expect(nav.push).toHaveBeenCalledWith("/games#duels");
    expect(api.questions).not.toHaveBeenCalled();
    expect(posts()).toHaveLength(0);
  });

  it("reads the creator's own score when the creator opens the link", async () => {
    duels = [duel({ creatorId: "me", opponentId: "friend", creatorScore: 4 })];
    setup();

    expect(await screen.findByText("Твій рахунок: 4 із 10.")).toBeInTheDocument();
  });

  it("does not start a duel that is not in the list", async () => {
    setup("challenge=other&mode=rating&seed=1");

    expect(await screen.findByRole("heading", { name: "Дуель не знайдено" })).toBeInTheDocument();
    expect(api.questions).not.toHaveBeenCalled();
    expect(posts()).toHaveLength(0);
  });

  it("waits for the session, then offers a guest to sign in", async () => {
    session.user = null;
    session.isLoading = true;
    const { rerender } = setup();
    expect(screen.getByText("Перевіряємо дуель…")).toBeInTheDocument();

    session.isLoading = false;
    rerender();

    fireEvent.click(screen.getByRole("button", { name: "Увійти" }));
    expect(screen.getByText("auth modal")).toBeInTheDocument();
    expect(api.fetchWithAuth).not.toHaveBeenCalled();
    expect(api.questions).not.toHaveBeenCalled();
  });

  it("checks the duel after a guest signs in, even with a recent cached list", async () => {
    nav.params = "challenge=c1";
    session.user = null;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
    client.setQueryData(webQueryKeys.gameChallenges("me"), [duel()]);
    const tree = () => (
      <QueryClientProvider client={client}>
        <BattleScreen />
      </QueryClientProvider>
    );
    const view = render(tree());
    expect(screen.getByRole("button", { name: "Увійти" })).toBeInTheDocument();

    session.user = { id: "me" };
    view.rerender(tree());

    expect(await screen.findByRole("button", { name: "Left 1" })).toBeInTheDocument();
  });

  it("starts only after a retry when the list fails to load", async () => {
    api.fetchWithAuth.mockResolvedValueOnce(json({ error: "down" }, 500));
    setup();

    expect(await screen.findByRole("heading", { name: "Не вдалося перевірити дуель" })).toBeInTheDocument();
    expect(api.questions).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));

    expect(await screen.findByRole("button", { name: "Left 1" })).toBeInTheDocument();
  });

  it("does not trust a cached list when the fresh request fails", async () => {
    nav.params = "challenge=c1";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["game-challenges", "me"], [duel()]);
    api.fetchWithAuth.mockRejectedValue(new TypeError("offline"));
    render(
      <QueryClientProvider client={client}>
        <BattleScreen />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole("heading", { name: "Не вдалося перевірити дуель" })).toBeInTheDocument();
    expect(api.questions).not.toHaveBeenCalled();
  });

  it("sends the same score again only when asked", async () => {
    post = async () => json({}, 500);
    setup();
    await playRound();

    const retry = await screen.findByRole("button", { name: "Надіслати ще раз" });
    expect(screen.getByText("Не вдалося надіслати рахунок.")).toBeInTheDocument();
    expect(posts()).toHaveLength(1);

    post = async () => { throw new TypeError("offline"); };
    fireEvent.click(retry);
    await waitFor(() => expect(posts()).toHaveLength(2));
    await screen.findByRole("button", { name: "Надіслати ще раз" });

    let release!: (response: Response) => void;
    post = () => new Promise((resolve) => { release = resolve; });
    const again = screen.getByRole("button", { name: "Надіслати ще раз" });
    fireEvent.click(again);
    fireEvent.click(again);
    const sending = await screen.findByRole("button", { name: "Надсилаємо…" });
    expect(sending).toHaveAttribute("aria-disabled", "true");
    expect(posts()).toHaveLength(3);

    await act(async () => release(json({})));

    expect(await screen.findByText("Рахунок надіслано.")).toBeInTheDocument();
    expect(screen.queryByText("Не вдалося надіслати рахунок.")).toBeNull();
    expect(screen.getByRole("button", { name: "До дуелей" })).toHaveFocus();
    expect(sentBodies()).toEqual(Array(3).fill({ challengeId: "c1", score: 10 }));
  });

  it("waits for a score still on its way and saves it after the player left", async () => {
    let release!: (response: Response) => void;
    post = () => new Promise((resolve) => { release = resolve; });
    nav.params = "challenge=c1";
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = (open: boolean) => (
      <QueryClientProvider client={client}>{open ? <BattleScreen /> : null}</QueryClientProvider>
    );
    const view = render(tree(true));
    await playRound();
    await waitFor(() => expect(posts()).toHaveLength(1));

    view.rerender(tree(false));
    view.rerender(tree(true));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByText("Перевіряємо дуель…")).toBeInTheDocument();

    view.rerender(tree(false));
    await act(async () => release(json({})));
    expect(client.getQueryData<Duel[]>(["game-challenges", "me"])?.[0].opponentScore).toBe(10);

    duels = [duel({ opponentScore: 10 })];
    view.rerender(tree(true));
    expect(await screen.findByRole("heading", { name: "Цей раунд уже зіграно" })).toBeInTheDocument();
    expect(api.questions).toHaveBeenCalledTimes(1);
    expect(posts()).toHaveLength(1);
  });

  it("does not carry a finished score into another duel", async () => {
    duels = [duel(), duel({ id: "c2", seed: 5 })];
    const { rerender } = setup("challenge=c1");
    await playRound();
    await screen.findByText("Рахунок надіслано.");

    nav.params = "challenge=c2";
    rerender();
    await screen.findByRole("button", { name: "Left 1" });

    expect(sentBodies()).toEqual([{ challengeId: "c1", score: 10 }]);
  });
});

describe("solo round", () => {
  it("keeps the replay button and never asks for duels", async () => {
    setup("mode=rating&format=rounds");
    await playRound();

    expect(screen.getByRole("button", { name: "Зіграти ще" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "До ігор" })).toBeInTheDocument();
    expect(api.fetchWithAuth).not.toHaveBeenCalled();
  });
});
