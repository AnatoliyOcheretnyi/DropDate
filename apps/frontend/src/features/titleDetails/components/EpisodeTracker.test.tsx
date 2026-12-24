import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Details } from "../../../shared/lib/release";
import { EpisodeTracker } from "./EpisodeTracker";
import { completed, fakeServer, seasons as listed, watching } from "./trackingTestServer";
import { TrackingStatus } from "./TrackingStatus";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), auth: { user: { id: "u1" } as { id: string } | null, accessToken: "token" as string | null } }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => mocks.auth,
  fetchWithAuth: mocks.fetch,
}));

let server: ReturnType<typeof fakeServer>;

function mount({ seasons = listed, status = false, mediaType = "tv" }: { seasons?: Details["seasons"]; status?: boolean; mediaType?: Details["mediaType"] } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const details: Details = { id: 7, title: "Series", mediaType, seasons };
  const tree = () => (
    <QueryClientProvider client={client}>
      {status ? <TrackingStatus details={details} hasWatchlist={false} /> : null}
      <EpisodeTracker details={details} />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, client, invalidate, again: () => view.rerender(tree()) };
}

const make = (season: number, episode: number) => screen.findByRole("button", { name: `Зробити поточною: сезон ${season}, серія ${episode}` });
const summaries = (container: HTMLElement) => [...container.querySelectorAll("summary")].map((node) => node.textContent);

describe("tracking in the episode list", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth = { user: { id: "u1" }, accessToken: "token" };
    server = fakeServer();
    mocks.fetch.mockImplementation(server.fetch);
  });

  it("shows the current episode in its season row and marks it", async () => {
    const { container } = mount();
    expect(await screen.findByText("Зараз тут")).toBeInTheDocument();
    expect(summaries(container)[0]).toContain("▶ Зараз тут: серія 3");
    expect(summaries(container)[1]).not.toContain("Зараз тут");
    expect(container.querySelectorAll("article[aria-current]")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Зробити поточною: сезон 1, серія 3" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Зробити поточною/ })).toHaveLength(11);
    expect(screen.queryByLabelText("Сезон")).not.toBeInTheDocument();
  });

  it("makes another episode current, keeps focus there and refreshes progress and home", async () => {
    server.saved = { ...watching, seasonNumber: 2, episodeNumber: 2 };
    const { container, invalidate } = mount();
    const button = await make(2, 2);
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(summaries(container)[1]).toContain("Зараз тут: серія 2"));
    expect(screen.getByText("Зараз тут")).toHaveFocus();
    expect(server.writes).toEqual([["/api/episodes/tracking", { tmdbId: 7, seasonNumber: 2, episodeNumber: 2 }]]);
    expect(await screen.findByText("Збережено. Позначки переглянутих серій не зміняться.")).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["episodes", "u1", 7] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["continue-watching", "u1"] });
  });

  it.each([
    ["not started", { inProgress: false, completed: false, rewatch: false }, ""],
    ["stopped", { ...watching, inProgress: false }, "Зупинка: серія 3"],
    ["completed", completed, ""],
  ])("offers every episode when %s and claims no current one", async (_, tracking, row) => {
    server.tracking = tracking;
    const { container } = mount();
    expect(await screen.findAllByRole("button", { name: /^Зробити поточною/ })).toHaveLength(12);
    expect(screen.queryByText("Зараз тут")).not.toBeInTheDocument();
    expect(container.querySelector("article[aria-current]")).toBeNull();
    const text = summaries(container).join("|");
    if (row) expect(text).toContain(row);
    else expect(text).not.toMatch(/Зупинка|Зараз тут/);
  });

  it("says why the current episode cannot be watched yet", async () => {
    server.tracking = { ...watching, availability: "upcoming" };
    const { container } = mount();
    await screen.findByText("Зараз тут");
    expect(summaries(container)[0]).toContain("Ще не вийшла");
  });

  it("shows a position in a season TMDB does not list", async () => {
    server.tracking = { ...watching, seasonNumber: 3, episodeNumber: 1, availability: "unknown" };
    const { container } = mount();
    const row = await waitFor(() => {
      const found = container.querySelector<HTMLElement>(".episode-tracker__unlisted");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(within(row).getByText("Сезон 3")).toBeInTheDocument();
    expect(row).toHaveTextContent("Зараз тут: серія 1 · Не вдалося перевірити дату виходу");
  });

  it("treats season 0 as a season", async () => {
    server.tracking = { ...watching, seasonNumber: 0, episodeNumber: 1 };
    const { container } = mount({ seasons: [{ seasonNumber: 0, name: "Спецвипуски", episodeCount: 2 }] });
    await screen.findByText("Зараз тут");
    expect(summaries(container)[0]).toContain("Зараз тут: серія 1");
    expect(container.querySelector(".episode-tracker__unlisted")).toBeNull();
  });

  it("keeps the previous position when a write fails and says so under that episode", async () => {
    server.writeStatus = 500;
    const { container } = mount();
    fireEvent.click(await make(1, 5));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Не вдалося зберегти");
    expect(alert.closest("article")).toContainElement(await make(1, 5));
    expect(summaries(container)[0]).toContain("Зараз тут: серія 3");
  });

  it("leaves the button to retry with after a failed write", async () => {
    server.writeStatus = 500;
    mount();
    const button = await make(1, 5);
    button.focus();
    fireEvent.click(button);
    await screen.findByRole("alert");
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "false");
    server.writeStatus = 200;
    fireEvent.click(button);
    expect(await screen.findByText("Зараз тут")).toBeInTheDocument();
    await waitFor(() => expect(server.writes).toHaveLength(2));
  });

  it("drops the error when an episode mark has moved the position there anyway", async () => {
    server.writeStatus = 500;
    const { client } = mount();
    fireEvent.click(await make(1, 5));
    await screen.findByRole("alert");
    server.tracking = { ...watching, episodeNumber: 5 };
    await client.invalidateQueries({ queryKey: ["episodes", "u1", 7] });
    await waitFor(() => expect(screen.getByText("Зараз тут").closest("article")).toHaveTextContent("Серія 5"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("names the action in a tooltip that Escape dismisses, and says when it is saving", async () => {
    mount();
    const button = await make(1, 5);
    expect(within(button).getByText("Зробити поточною")).toBeInTheDocument();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(button).toHaveClass("is-dismissed");
    fireEvent.blur(button);
    expect(button).not.toHaveClass("is-dismissed");
    let finish = () => {};
    mocks.fetch.mockImplementation(async (url: string, init: RequestInit = {}) => {
      if (init.method === "POST") await new Promise<void>((resolve) => { finish = resolve; });
      return server.fetch(url, init);
    });
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveAccessibleName("Зберігаємо…"));
    expect(within(button).queryByText("Зробити поточною")).not.toBeInTheDocument();
    finish();
    await waitFor(() => expect(button).toHaveAccessibleName("Зробити поточною: сезон 1, серія 5"));
  });

  it("sends one request for two fast clicks, and one for the hero and a card together", async () => {
    mount({ status: true });
    const card = await make(1, 5);
    const stop = screen.getByRole("button", { name: "Припинити дивитися" });
    fireEvent.click(card);
    fireEvent.click(card);
    fireEvent.click(stop);
    await waitFor(() => expect(server.writes).toHaveLength(1));
    await waitFor(() => expect(card).toHaveAttribute("aria-disabled", "false"));
    expect(server.writes).toHaveLength(1);
  });

  it("drops an error once a later write from the other place starts", async () => {
    server.writeStatus = 500;
    mount({ status: true });
    fireEvent.click(await make(1, 5));
    await screen.findByRole("alert");
    server.writeStatus = 200;
    fireEvent.click(screen.getByRole("button", { name: "Припинити дивитися" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("does not carry a write error to another account", async () => {
    server.writeStatus = 500;
    const { again } = mount({ status: true });
    fireEvent.click(await make(1, 5));
    await screen.findByRole("alert");
    mocks.auth = { user: { id: "u2" }, accessToken: "token2" };
    again();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a failed episode write inside its season", async () => {
    server.writeStatus = 500;
    mount();
    fireEvent.click((await screen.findAllByText("✓ Переглянуто все"))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося зберегти. Спробуй ще раз.");
  });

  it("refreshes progress and the home rail after an episode mark", async () => {
    const { invalidate } = mount();
    fireEvent.click((await screen.findAllByText("✓ Переглянуто все"))[0]);
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["continue-watching", "u1"] }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["episodes", "u1", 7] });
  });

  it.each([404, 503])("adds nothing to the seasons when tracking answers %i", async (status) => {
    server.readStatus = status;
    const { client } = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("button", { name: /^Зробити поточною/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Епізоди" })).toBeInTheDocument();
  });

  it("is absent without seasons", () => {
    const { container } = mount({ seasons: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it.each(["signed out", "a movie"])("renders nothing and sends nothing for %s", (who) => {
    if (who === "signed out") mocks.auth = { user: null, accessToken: null };
    const { container } = mount({ status: true, mediaType: who === "a movie" ? "movie" : "tv" });
    expect(container).toBeEmptyDOMElement();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
