import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { useWakeStore } from "../../../shared/state/backendWake";
import { OfflineScreen } from "./OfflineScreen";

const track = vi.hoisted(() => vi.fn());
vi.mock("../../../shared/lib/analytics", () => ({ track }));

const network = vi.fn<typeof fetch>();
const gone = () => Promise.reject(new TypeError("Failed to fetch"));
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  track.mockReset();
  network.mockReset().mockImplementation(gone);
  vi.stubGlobal("fetch", network);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("offline page", () => {
  it("keeps the wake overlay away while it is on screen", () => {
    const view = render(<OfflineScreen />);
    expect(useWakeStore.getState().quiet).toBe(true);
    view.unmount();
    expect(useWakeStore.getState().quiet).toBe(false);
  });

  it("counts one opening, also under StrictMode and after the network returns", async () => {
    render(
      <StrictMode>
        <OfflineScreen />
      </StrictMode>,
    );
    await tick(0);
    network.mockImplementation(async () => new Response("{}"));
    await tick(10_000);
    expect(track.mock.calls).toEqual([["offline_opened"]]);
  });

  it("says when nothing is saved and offers to try again", async () => {
    render(<OfflineScreen />);
    await tick(0);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Немає мережі",
    );
    expect(
      screen.getByText("На цьому пристрої поки немає збереженого списку."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Спробувати ще" }),
    ).toBeInTheDocument();
  });

  it("shows the saved list, with a placeholder for a poster that fails", async () => {
    localStorage.setItem(
      "dropdate:offline-list:v1",
      JSON.stringify({
        v: 1,
        userId: "u1",
        items: [
          {
            title: "Дюна",
            date: "2030-07-01T12:00:00Z",
            posterUrl: "https://image.tmdb.org/t/p/w500/a.jpg",
          },
        ],
      }),
    );
    const { container } = render(<OfflineScreen />);
    await tick(0);
    expect(screen.getByText("Дюна")).toBeInTheDocument();
    expect(screen.getByText(/1 лип/)).toBeInTheDocument();
    const poster = container.querySelector("img")!;
    expect(poster.src).toBe("https://image.tmdb.org/t/p/w185/a.jpg");
    fireEvent.error(poster);
    expect(container.querySelector("img")).toBeNull();
  });

  it.each([200, 502, 503])(
    "counts a %s answer as the network being back",
    async (status) => {
      render(<OfflineScreen />);
      await tick(0);
      network.mockImplementation(async () => new Response("{}", { status }));
      await tick(10_000);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Мережа повернулась",
      );
      expect(
        screen.getByRole("button", { name: "Повернутися" }),
      ).toBeInTheDocument();

      await act(async () => {
        window.dispatchEvent(new Event("offline"));
      });
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Немає мережі",
      );
    },
  );

  it("opens the game and gives focus back when it is skipped", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    render(<OfflineScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Зіграти" }));
    expect(
      screen.getByRole("button", { name: "Стрибнути" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Пропустити гру" }));
    await tick(50);
    expect(screen.getByRole("button", { name: "Зіграти" })).toHaveFocus();
    vi.restoreAllMocks();
  });
});
