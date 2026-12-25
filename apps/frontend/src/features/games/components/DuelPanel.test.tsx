import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Friendship } from "../../../shared/types/friends";
import { DuelPanel } from "./DuelPanel";

const api = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "me" }, accessToken: "token" }),
  fetchWithAuth: api.fetchWithAuth,
}));

const friends = [{ user: { id: "anna", username: "anna.kino", email: "a@example.com" } }] as Friendship[];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const base = { gameId: "release_date", seed: 9 };
const onOpen = vi.fn();

function setup(list = friends, cached?: unknown[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (cached) client.setQueryData(["game-challenges", "me"], cached);
  return render(
    <QueryClientProvider client={client}>
      <DuelPanel friends={list} friendsLoading={false} isCreating={false} announcement="" onCreate={vi.fn()} onOpen={onOpen} />
    </QueryClientProvider>,
  );
}

const rows = () => screen.getAllByRole("listitem").map((row) => row.textContent);

beforeEach(() => vi.resetAllMocks());

describe("duel list", () => {
  it("offers to play only when my score is missing, as creator or opponent", async () => {
    api.fetchWithAuth.mockResolvedValue(json({ items: [
      { ...base, id: "a", creatorId: "anna", opponentId: "me", creatorScore: 3 },
      { ...base, id: "b", creatorId: "me", opponentId: "gone", gameId: "rating" },
      { ...base, id: "c", creatorId: "me", opponentId: "anna", creatorScore: 0 },
    ] }));
    setup();

    const buttons = await screen.findAllByRole("button", { name: /Зіграти/ });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveTextContent("@anna.kinoДати релізуТвій хід");
    expect(buttons[1]).toHaveTextContent("другРейтингиТвій хід");
    fireEvent.click(buttons[0]);
    expect(onOpen).toHaveBeenCalledWith("/games/battle?mode=release_date&challenge=a&seed=9");
    expect(rows()[2]).toContain("Чекаємо на друга");
    expect(rows()[2]).toContain("Твій рахунок 0 із 10");
  });

  it("names the winner from either side", async () => {
    api.fetchWithAuth.mockResolvedValue(json({ items: [
      { ...base, id: "a", creatorId: "me", opponentId: "anna", creatorScore: 8, opponentScore: 6 },
      { ...base, id: "b", creatorId: "anna", opponentId: "me", creatorScore: 9, opponentScore: 0 },
      { ...base, id: "c", creatorId: "gone", opponentId: "me", creatorScore: 2, opponentScore: 5 },
      { ...base, id: "d", creatorId: "me", opponentId: "gone", creatorScore: 1, opponentScore: 7 },
      { ...base, id: "e", creatorId: "me", opponentId: "anna", creatorScore: 0, opponentScore: 0 },
    ] }));
    setup();
    await screen.findByRole("list", { name: "Твої дуелі" });

    const [won, lost, wonAsOpponent, lostToStranger, draw] = rows();
    expect(won).toContain("Ти переміг(-ла)");
    expect(won).toContain("Рахунок: твій 8, суперника 6");
    expect(lost).toContain("Переміг(-ла) @anna.kino");
    expect(lost).toContain("Рахунок: твій 0, суперника 9");
    expect(wonAsOpponent).toContain("Ти переміг(-ла)");
    expect(lostToStranger).toContain("Переміг(-ла) друг");
    expect(draw).toContain("Нічия");
    expect(screen.queryByRole("button", { name: /Зіграти/ })).toBeNull();
  });

  it("shows the empty text only after loading, also without friends", async () => {
    api.fetchWithAuth.mockResolvedValue(json({ items: null }));
    setup([]);

    expect(screen.getByText("Завантажуємо дуелі…")).toBeInTheDocument();
    expect(screen.queryByText("Дуелей ще немає — створи першу.")).toBeNull();
    expect(await screen.findByText("Дуелей ще немає — створи першу.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Створити виклик/ })).toBeNull();
  });

  it.each([
    ["a network failure", () => Promise.reject(new TypeError("offline"))],
    ["a non-2xx answer", () => Promise.resolve(json({}, 502))],
    ["an answer without a list", () => Promise.resolve(json({ error: "x" }))],
  ])("tells %s apart from an empty list and retries", async (_name, failure) => {
    api.fetchWithAuth.mockImplementationOnce(failure).mockImplementation(async () => json({ items: [] }));
    setup();

    expect(await screen.findByText("Не вдалося завантажити дуелі.")).toBeInTheDocument();
    expect(screen.queryByText("Дуелей ще немає — створи першу.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));

    expect(await screen.findByText("Дуелей ще немає — створи першу.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Твої дуелі" })).toHaveFocus());
  });

  it("does not claim there are no duels when refreshing an empty cached list fails", async () => {
    api.fetchWithAuth.mockResolvedValueOnce(json({}, 500)).mockImplementation(async () => json({ items: [] }));
    setup(friends, []);

    expect(await screen.findByText("Не вдалося завантажити дуелі.")).toBeInTheDocument();
    expect(screen.queryByText("Дуелей ще немає — створи першу.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));

    expect(await screen.findByText("Дуелей ще немає — створи першу.")).toBeInTheDocument();
    expect(screen.queryByText("Не вдалося завантажити дуелі.")).toBeNull();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Твої дуелі" })).toHaveFocus());
  });

  it("keeps a cached list but says that refreshing it failed", async () => {
    api.fetchWithAuth.mockRejectedValue(new TypeError("offline"));
    setup(friends, [{ ...base, id: "a", creatorId: "me", opponentId: "anna", creatorScore: 4 }]);

    expect(await screen.findByText("Не вдалося завантажити дуелі.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Спробувати ще раз" })).toBeInTheDocument();
    expect(rows()[0]).toContain("Чекаємо на друга");
  });

  it("shows six duels and says how many hidden ones wait for me", async () => {
    api.fetchWithAuth.mockResolvedValue(json({ items: Array.from({ length: 8 }, (_, i) => ({
      ...base, id: `${i}`, creatorId: "me", opponentId: "anna", ...(i === 7 ? {} : { creatorScore: 5 }),
    })) }));
    setup();

    const more = await screen.findByRole("button", { name: "Показати ще 2 · твій хід: 1" });
    expect(rows()).toHaveLength(6);
    fireEvent.click(more);
    expect(rows()).toHaveLength(8);
    expect(more).toHaveTextContent("Згорнути");
    expect(more).toHaveAttribute("aria-expanded", "true");
  });
});
