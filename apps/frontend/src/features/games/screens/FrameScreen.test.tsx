import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_KEY } from "../store/frameStore";
import { FrameScreen } from "./FrameScreen";

const api = vi.hoisted(() => ({ day: "2027-01-01", frame: "ok" as string }));
const track = vi.hoisted(() => vi.fn());

vi.mock("../../../shared/lib/analytics", () => ({ track }));

vi.mock("../../../shared/api/http", () => ({
  requestApi: async ({ url }: { url: string }) => {
    if (url === "/api/suggest") {
      return {
        ok: true,
        status: 200,
        payload: {
          results: [
            { id: 7, title: "Амелі", mediaType: "movie", year: "2001" },
            { id: 8, title: "Амадей", mediaType: "movie", year: "1984" },
            { id: 9, title: "Америка, серіал", mediaType: "tv" },
          ],
        },
      };
    }
    if (api.frame === "fail") throw new Error("network");
    if (api.frame === "old") return { ok: false, status: 400, payload: { error: "unsupported mode" } };
    const card = {
      tmdbId: 7,
      mediaType: "movie",
      title: "Амелі",
      year: "2001",
      releaseDate: "2001-04-25",
      backdropUrl: "https://image.tmdb.org/t/p/w780/abc.jpg",
      genres: ["Комедія"],
    };
    return {
      ok: true,
      status: 200,
      payload: {
        items: api.frame === "empty" ? [] : [{ id: "q_01", mode: "frame", card, answerId: 7 }],
        meta: { mode: "frame", day: api.day },
      },
    };
  },
}));
vi.mock("../components/GameShell", () => ({
  GameShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("../components/GameFinds", () => ({
  GameFinds: ({ titles }: { titles: { title: string }[] }) => <div data-testid="finds">{titles[0].title}</div>,
}));

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <FrameScreen />
    </QueryClientProvider>,
  );
const field = () => screen.findByRole("combobox", { name: "Назва фільму" });

/** Picks the n-th suggestion with the keyboard. */
async function pick(position: number) {
  const input = await field();
  fireEvent.change(input, { target: { value: "ам" } });
  await screen.findAllByRole("option");
  for (let i = 0; i < position; i += 1) fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2027-01-01T12:00:00Z") });
  api.day = "2027-01-01";
  api.frame = "ok";
  track.mockReset();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

describe("FrameScreen", () => {
  it("does not leak the title while playing and keeps attempts over a reload", async () => {
    const first = open();
    await pick(2);
    expect(screen.getByText("Спроба 2 з 6")).toBeInTheDocument();
    expect(screen.getByTestId("frame-announcement")).toHaveTextContent("Не «Амадей». Лишилось спроб: 5.");
    expect(first.container.innerHTML).not.toContain("Амелі");
    expect(screen.getByRole("img")).toHaveAttribute("alt", "Кадр дня");
    first.unmount();

    open();
    await field();
    expect(screen.getByText("Спроба 2 з 6")).toBeInTheDocument();
  });

  const games = (event: string) => [event, { surface: "games" }];

  it("counts the start on the first attempt of the day and the end on a win", async () => {
    const first = open();
    await field();
    expect(track).not.toHaveBeenCalled();
    await pick(2);
    expect(track.mock.calls).toEqual([games("daily_frame_started")]);
    // A repeat does not count, and a restored round says nothing.
    fireEvent.change(await field(), { target: { value: "ам" } });
    fireEvent.click(await screen.findByRole("option", { name: /Амадей/ }));
    first.unmount();
    const second = open();
    await field();
    expect(track).toHaveBeenCalledTimes(1);

    await pick(1);
    await screen.findByRole("heading", { name: /Вгадано 2\/6/ });
    expect(track.mock.calls).toEqual([
      games("daily_frame_started"),
      games("daily_frame_finished"),
    ]);
    second.unmount();
    open();
    await screen.findByRole("heading", { name: /Вгадано 2\/6/ });
    expect(track).toHaveBeenCalledTimes(2);
  });

  it("counts both for a win at the first attempt", async () => {
    open();
    await pick(1);
    await screen.findByRole("heading", { name: /Вгадано 1\/6/ });
    expect(track.mock.calls).toEqual([
      games("daily_frame_started"),
      games("daily_frame_finished"),
    ]);
  });

  it("offers films only and does not spend an attempt on a repeat", async () => {
    open();
    await pick(2);
    const input = await field();
    fireEvent.change(input, { target: { value: "ам" } });
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    fireEvent.click(screen.getByRole("option", { name: /Амадей.*вже пробував/ }));
    expect(screen.getByText("Спроба 2 з 6")).toBeInTheDocument();
    expect(screen.getByTestId("frame-announcement")).toHaveTextContent("Спробу не витрачено");
  });

  it("closes the list with Escape", async () => {
    open();
    const input = await field();
    fireEvent.change(input, { target: { value: "ам" } });
    await screen.findAllByRole("option");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("focuses the result, and shows it after a reload even when the request fails", async () => {
    const first = open();
    await pick(1);
    const heading = await screen.findByRole("heading", { name: "Вгадано 1/6: «Амелі»" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByTestId("finds")).toHaveTextContent("Амелі");
    expect(screen.getByText(/Наступна гра через/)).toBeInTheDocument();
    first.unmount();

    api.frame = "fail";
    open();
    expect(await screen.findByRole("heading", { name: /Вгадано 1\/6/ })).toBeInTheDocument();
  });

  it("copies a result without the title, and shows the text when copying fails", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    open();
    await pick(1);
    const share = await screen.findByRole("button", { name: "Поділитись результатом" });
    fireEvent.click(share);
    expect(await screen.findByText("Результат скопійовано")).toBeInTheDocument();
    expect(writeText.mock.calls[0][0]).toContain(`🟩\n${window.location.origin}/games/frame`);
    expect(writeText.mock.calls[0][0]).not.toContain("Амелі");
    fireEvent.click(share);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося скопіювати");
  });

  it("asks again at 00:00 UTC, drops the unfinished round and starts the new day", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    await pick(2);
    api.day = "2027-01-02";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(await screen.findByText("Спроба 1 з 6")).toBeInTheDocument();
    expect(screen.getByTestId("frame-announcement")).toHaveTextContent("нова гра дня");
    const saved = JSON.parse(localStorage.getItem(FRAME_KEY)!);
    expect(saved.round.day).toBe("2027-01-02");
    expect(saved.stats.currentStreak).toBe(0);
  });

  it("keeps the old day without a tight loop while the server has not moved", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    await pick(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(screen.getByText("Чекаємо на новий кадр…")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(FRAME_KEY)!).stats.distribution[0]).toBe(1);
  });

  it("gives a new day a new picture, so the sharp one cannot fade into it", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    await pick(1);
    const finished = (await screen.findByRole("img")).closest(".framegame__frame");
    api.day = "2027-01-02";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    await screen.findByText("Спроба 1 з 6");
    expect(screen.getByRole("img").closest(".framegame__frame")).not.toBe(finished);
  });

  it("starts the new day when the tab becomes visible again, with a new picture", async () => {
    open();
    await pick(1);
    const finished = (await screen.findByRole("img")).closest(".framegame__frame");
    // Timers of a sleeping tab have not fired; only the clock has moved.
    vi.setSystemTime(new Date("2027-01-02T09:00:00Z"));
    api.day = "2027-01-02";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await screen.findByText("Спроба 1 з 6")).toBeInTheDocument();
    expect(screen.getByRole("img").closest(".framegame__frame")).not.toBe(finished);
    expect(JSON.parse(localStorage.getItem(FRAME_KEY)!).stats.lastFinishedDay).toBe("2027-01-01");
  });

  it("takes no answers for an ended day until the server confirms it", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    await pick(2);
    api.frame = "fail";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Доба минула");
    expect(screen.queryByRole("combobox")).toBeNull();
    const saved = JSON.parse(localStorage.getItem(FRAME_KEY)!);
    expect(saved.round.guesses).toHaveLength(1);
    expect(saved.stats.lastFinishedDay).toBeNull();

    api.frame = "ok";
    api.day = "2027-01-02";
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));
    expect(await screen.findByText("Спроба 1 з 6")).toBeInTheDocument();
    expect(await field()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes the new day from another tab and drops the ended-day message", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    await pick(2);
    api.frame = "fail";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Доба минула");
    const saved = JSON.parse(localStorage.getItem(FRAME_KEY)!);
    saved.round = { ...saved.round, day: "2027-01-02", guesses: [] };
    localStorage.setItem(FRAME_KEY, JSON.stringify(saved));
    fireEvent(window, new StorageEvent("storage", { key: FRAME_KEY }));
    expect(await field()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stops taking answers when a check fails after the old day was confirmed", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    await pick(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(await field()).toBeInTheDocument();
    api.frame = "fail";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Доба минула");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("does not count a pick made after 00:00 UTC before the day is checked", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    const input = await field();
    fireEvent.change(input, { target: { value: "ам" } });
    await screen.findAllByRole("option");
    api.frame = "fail";
    // The clock moves past midnight while the timer has not fired yet.
    vi.setSystemTime(new Date("2027-01-02T00:00:00.500Z"));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Доба минула");
    expect(JSON.parse(localStorage.getItem(FRAME_KEY)!).round.guesses).toHaveLength(0);
  });

  it("goes on with the old day once the server confirms it after 00:00 by this clock", async () => {
    vi.setSystemTime(new Date("2027-01-01T23:59:50Z"));
    open();
    await pick(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    const input = await field();
    fireEvent.change(input, { target: { value: "ам" } });
    await screen.findAllByRole("option");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: /Вгадано 2\/6/ })).toBeInTheDocument();
  });

  it("does not let a suggestion of the previous text be picked", async () => {
    open();
    const input = await field();
    fireEvent.change(input, { target: { value: "ам" } });
    await screen.findAllByRole("option");
    fireEvent.change(input, { target: { value: "дюна" } });
    expect(screen.queryByRole("option")).toBeNull();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("Спроба 1 з 6")).toBeInTheDocument();
  });

  it.each([
    ["fail", "Не вдалося отримати кадр дня."],
    ["old", "Не вдалося отримати кадр дня."],
    ["empty", "Сьогодні кадр недоступний."],
  ])("explains a %s backend and lets retry", async (kind, message) => {
    api.frame = kind;
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(localStorage.getItem(FRAME_KEY)).toBeNull();
    api.frame = "ok";
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще раз" }));
    expect(await field()).toBeInTheDocument();
  });
});
