import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Details } from "../../../shared/lib/release";
import type { SeriesTracking } from "../../../shared/lib/tracking";
import { EpisodeTracker } from "./EpisodeTracker";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "u1" }, accessToken: "token" }),
  fetchWithAuth: mocks.fetch,
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const watching: SeriesTracking = { inProgress: true, completed: false, rewatch: false, seasonNumber: 1, episodeNumber: 3, availability: "aired" };
const completed: SeriesTracking = { inProgress: false, completed: true, rewatch: false, seasonNumber: 2, episodeNumber: 4 };

let server: { tracking: SeriesTracking; readStatus: number; writeStatus: number; saved: SeriesTracking; writes: unknown[] };

function mount(seasons: Details["seasons"] = [
  { seasonNumber: 1, name: "Сезон 1", episodeCount: 8 },
  { seasonNumber: 2, name: "Сезон 2", episodeCount: 4 },
]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const view = render(
    <QueryClientProvider client={client}>
      <EpisodeTracker details={{ id: 7, title: "Series", mediaType: "tv", seasons }} />
    </QueryClientProvider>,
  );
  return { ...view, client, invalidate };
}

describe("series tracking panel", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    server = { tracking: watching, saved: watching, readStatus: 200, writeStatus: 200, writes: [] };
    mocks.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (init.method === "POST") {
        server.writes.push([url, JSON.parse(String(init.body))]);
        if (server.writeStatus !== 200) return json({}, server.writeStatus);
        server.tracking = server.saved;
        return json(url.endsWith("tracking") ? { tracking: server.saved } : { status: "updated" });
      }
      if (url.startsWith("/api/episodes/tracking")) return json({ tracking: server.tracking }, server.readStatus);
      return json({ items: [] });
    });
  });

  it("shows the current episode without opening a season and highlights it", async () => {
    mount();
    expect(await screen.findByText("Сезон 1 · Серія 3")).toBeInTheDocument();
    expect(screen.getByText("Дивлюся зараз")).toBeInTheDocument();
    expect(screen.getByText("Зараз тут")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Зберегти" })).toHaveAttribute("aria-disabled", "true");
  });

  it("clears the status and refreshes progress and the home slider", async () => {
    server.saved = { ...watching, inProgress: false };
    const { invalidate } = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Прибрати з «Дивлюся зараз»" }));
    expect(await screen.findByRole("button", { name: "Додати в «Дивлюся зараз»" })).toBeInTheDocument();
    expect(screen.getByText("Зупинка: Сезон 1 · Серія 3")).toBeInTheDocument();
    expect(server.writes).toEqual([["/api/episodes/tracking", { tmdbId: 7, inProgress: false }]]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["episodes", "u1", 7] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["continue-watching", "u1"] });
  });

  it("restarts a completed series as a rewatch", async () => {
    server.tracking = completed;
    server.saved = { ...watching, rewatch: true, episodeNumber: 1 };
    mount();
    expect(await screen.findByText("Усі серії переглянуто")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Додати в «Дивлюся зараз»" }));
    expect(await screen.findByText("Сезон 1 · Серія 1")).toBeInTheDocument();
    expect(screen.getByText("Повторний перегляд")).toBeInTheDocument();
    expect(server.writes).toEqual([["/api/episodes/tracking", { tmdbId: 7, inProgress: true }]]);
  });

  it("prefills the first episode for a completed series, which has no position", async () => {
    server.tracking = { inProgress: false, completed: true, rewatch: false };
    mount();
    expect(await screen.findByLabelText("Сезон")).toHaveValue("1");
    expect(screen.getByLabelText("Серія")).toHaveValue("1");
    expect(screen.getByLabelText("Сезон").querySelectorAll("option")).toHaveLength(2);
    expect(screen.queryByText(/^Зупинка/)).not.toBeInTheDocument();
  });

  it("changes the position only on save, resetting the episode with the season", async () => {
    server.saved = { ...watching, seasonNumber: 2, episodeNumber: 2 };
    mount();
    fireEvent.change(await screen.findByLabelText("Сезон"), { target: { value: "2" } });
    expect(screen.getByLabelText("Серія")).toHaveValue("1");
    fireEvent.change(screen.getByLabelText("Серія"), { target: { value: "2" } });
    expect(server.writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(await screen.findByText("Сезон 2 · Серія 2")).toBeInTheDocument();
    expect(server.writes).toEqual([["/api/episodes/tracking", { tmdbId: 7, seasonNumber: 2, episodeNumber: 2 }]]);
  });

  it("keeps the previous state and the draft when a write fails", async () => {
    server.writeStatus = 500;
    mount();
    fireEvent.change(await screen.findByLabelText("Серія"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося зберегти. Спробуй ще раз.");
    expect(screen.getByText("Сезон 1 · Серія 3")).toBeInTheDocument();
    expect(screen.getByLabelText("Серія")).toHaveValue("5");
  });

  it("reports a failed episode write inside its season", async () => {
    server.writeStatus = 500;
    mount();
    fireEvent.click((await screen.findAllByText("✓ Переглянуто все"))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося зберегти. Спробуй ще раз.");
  });

  it("hides the panel on 404 and keeps the seasons", async () => {
    server.readStatus = 404;
    const { client } = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("button", { name: /Дивлюся зараз/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Не вдалося завантажити прогрес.")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Епізоди" })).toBeInTheDocument();
  });

  it("offers a retry on a load error and never claims the series is not watched", async () => {
    server.readStatus = 503;
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося завантажити прогрес.");
    expect(screen.queryByText("Ти зараз не дивишся цей серіал")).not.toBeInTheDocument();
    server.readStatus = 200;
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
    expect(await screen.findByText("Сезон 1 · Серія 3")).toBeInTheDocument();
  });

  it("keeps the remove button when TMDB lists no seasons", async () => {
    mount([]);
    expect(await screen.findByRole("button", { name: "Прибрати з «Дивлюся зараз»" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Сезон")).not.toBeInTheDocument();
  });
});
