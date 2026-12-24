import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SeriesTracking } from "../../../shared/lib/tracking";
import { completed, fakeServer, watching } from "./trackingTestServer";
import { TrackingStatus } from "./TrackingStatus";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), auth: { user: { id: "u1" }, accessToken: "token" } }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => mocks.auth,
  fetchWithAuth: mocks.fetch,
}));

const hint = "«Хочу подивитись» — твій список. Серіал уже в прогресі, а список сам не зміниться.";
const stopped: SeriesTracking = { ...watching, inProgress: false };
let server: ReturnType<typeof fakeServer>;

function mount(hasWatchlist = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const tree = () => (
    <QueryClientProvider client={client}>
      <TrackingStatus details={{ id: 7, title: "Series", mediaType: "tv", seasons: [] }} hasWatchlist={hasWatchlist} />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, client, invalidate, again: () => view.rerender(tree()) };
}

describe("series state by the list buttons", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth = { user: { id: "u1" }, accessToken: "token" };
    server = fakeServer();
    mocks.fetch.mockImplementation(server.fetch);
  });

  it("says the series is in progress and where", async () => {
    mount();
    expect(await screen.findByText("Дивлюся зараз · Сезон 1 · Серія 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Припинити дивитися" })).toBeInTheDocument();
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
  });

  it("stops, keeps focus on the button and refreshes progress and home", async () => {
    server.saved = stopped;
    const { invalidate } = mount(true);
    const button = await screen.findByRole("button", { name: "Припинити дивитися" });
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByRole("button", { name: "Продовжити дивитися" })).toBe(button);
    expect(button).toHaveFocus();
    expect(screen.getByText("Зупинка: Сезон 1 · Серія 3")).toBeInTheDocument();
    expect(screen.getByText("Позначки й оцінки залишаться.")).toBeInTheDocument();
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    expect(await screen.findByText("Збережено. Позначки й оцінки залишаться.")).toBeInTheDocument();
    expect(server.writes).toEqual([["/api/episodes/tracking", { tmdbId: 7, inProgress: false }]]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["episodes", "u1", 7] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["continue-watching", "u1"] });
  });

  it("says that nothing is lost when a stopped series has no position left to show", async () => {
    server.saved = { inProgress: false, completed: false, rewatch: false };
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Припинити дивитися" }));
    expect(await screen.findByText("Позначки й оцінки залишаться.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Почати дивитися" })).toBeInTheDocument();
  });

  it("starts a series that was never started, without touching lists", async () => {
    server.tracking = { inProgress: false, completed: false, rewatch: false };
    mount(true);
    const button = await screen.findByRole("button", { name: "Почати дивитися" });
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByText(hint)).toBeInTheDocument();
    expect(server.writes).toEqual([["/api/episodes/tracking", { tmdbId: 7, inProgress: true }]]);
    expect(mocks.fetch.mock.calls.every(([url]) => String(url).startsWith("/api/episodes/tracking"))).toBe(true);
  });

  it("restarts a completed series as a rewatch", async () => {
    server.tracking = completed;
    server.saved = { ...watching, rewatch: true, episodeNumber: 1 };
    mount();
    expect(await screen.findByText("Усі серії переглянуто")).toBeInTheDocument();
    expect(screen.queryByText(/^Зупинка/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Дивитися знову" }));
    expect(await screen.findByText("Повторний перегляд · Сезон 1 · Серія 1")).toBeInTheDocument();
    expect(server.writes).toEqual([["/api/episodes/tracking", { tmdbId: 7, inProgress: true }]]);
  });

  it.each([
    [{ availability: "upcoming", airDate: "2099-12-25" }, "Ще не вийшла · 25 груд. 2099"],
    [{ availability: "upcoming" }, "Ще не вийшла"],
    [{ availability: "unknown" }, "Не вдалося перевірити дату виходу"],
  ] as const)("says why the episode is not out: %o", async (state, note) => {
    server.tracking = { ...watching, ...state };
    mount();
    expect(await screen.findByText(note)).toBeInTheDocument();
  });

  it("shows season 0 and a series in progress without a position", async () => {
    server.tracking = { ...watching, seasonNumber: 0 };
    const first = mount();
    expect(await screen.findByText("Дивлюся зараз · Сезон 0 · Серія 3")).toBeInTheDocument();
    first.unmount();
    server.tracking = { inProgress: true, completed: false, rewatch: false };
    mount();
    expect(await screen.findByText("Дивлюся зараз")).toBeInTheDocument();
  });

  it("keeps the previous state when a write fails", async () => {
    server.writeStatus = 500;
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Припинити дивитися" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося зберегти. Спробуй ще раз.");
    expect(screen.getByText("Дивлюся зараз · Сезон 1 · Серія 3")).toBeInTheDocument();
  });

  it("renders nothing on 404", async () => {
    server.readStatus = 404;
    const { client, container } = mount(true);
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(container).toBeEmptyDOMElement();
  });

  it("claims nothing while loading, offers a retry on an error and moves focus to the state", async () => {
    server.readStatus = 503;
    mount(true);
    expect(screen.getByText("Завантажуємо прогрес…")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося завантажити прогрес.");
    expect(screen.queryByRole("button", { name: /дивитися/ })).not.toBeInTheDocument();
    server.readStatus = 200;
    const retry = screen.getByRole("button", { name: "Спробувати ще" });
    retry.focus();
    fireEvent.click(retry);
    const state = await screen.findByText("Дивлюся зараз · Сезон 1 · Серія 3");
    await waitFor(() => expect(state.closest(".tracking-status__line")).toHaveFocus());
  });

  it("shows none of the previous account's state after a switch", async () => {
    server.writeStatus = 500;
    const { again } = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Припинити дивитися" }));
    await screen.findByRole("alert");

    server.tracking = { inProgress: false, completed: false, rewatch: false };
    mocks.auth = { user: { id: "u2" }, accessToken: "token2" };
    again();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Дивлюся зараз · Сезон 1 · Серія 3")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Почати дивитися" })).toBeInTheDocument();
  });
});
