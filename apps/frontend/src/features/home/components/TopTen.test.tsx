import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TopTen } from "./TopTen";

function mount() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TopTen items={[{ id: 1, mediaType: "movie", title: "Popular film" }]} />
    </QueryClientProvider>,
  );
}
afterEach(() => vi.unstubAllGlobals());
describe("home popularity periods", () => {
  it("keeps separate charts and ignores a late response from an old period", async () => {
    let resolveDay!: (r: Response) => void;
    const fetch = vi.fn().mockImplementation((url: string) =>
      url.includes("window=day")
        ? new Promise<Response>((resolve) => {
            resolveDay = resolve;
          })
        : Promise.resolve(
            new Response(
              JSON.stringify({
                movies: [{ id: 3, mediaType: "movie", title: "Week film" }],
              }),
            ),
          ),
    );
    vi.stubGlobal("fetch", fetch);
    mount();
    expect(screen.getByText("Popular film")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Сьогодні" }));
    expect(screen.getByText("Popular film")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Цього тижня" }));
    expect(await screen.findByText("Week film")).toBeInTheDocument();
    resolveDay(
      new Response(
        JSON.stringify({
          movies: [{ id: 2, mediaType: "movie", title: "Day film" }],
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("Day film")).not.toBeInTheDocument(),
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/trending?window=day&limit=10",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/trending?window=week&limit=10",
      expect.anything(),
    );
    const film = screen.getByRole("link", { name: /^Week film/ });
    expect(film).toHaveAttribute("href", "/title/movie/3");
    expect(film.querySelector("button")).toBeNull();
    let intercepted = false;
    document.addEventListener("click", (event) => {
      intercepted = event.defaultPrevented;
      event.preventDefault();
    }, { once: true });
    fireEvent.click(film, { ctrlKey: true });
    expect(intercepted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Популярне зараз" }));
    expect(screen.getByText("Popular film")).toBeInTheDocument();
  });
  it("keeps the last chart and offers retry when the requested period fails", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 503 }));
    // A live backend that fails one chart, not a sleeping one.
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url === "/api/health"
        ? Promise.resolve(new Response("{}"))
        : fetch(url, init),
    );
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Сьогодні" }));
    const retry = await screen.findByRole(
      "button",
      { name: "Повторити" },
      { timeout: 3000 },
    );
    expect(screen.getByText("Popular film")).toBeInTheDocument();
    fetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          movies: [{ id: 2, mediaType: "movie", title: "Recovered" }],
        }),
      ),
    );
    fireEvent.click(retry);
    expect(await screen.findByText("Recovered")).toBeInTheDocument();
  });
});
