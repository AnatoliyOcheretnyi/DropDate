import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContinueWatching } from "./ContinueWatching";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), userId: "u1" }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: mocks.userId }, accessToken: "token" }),
  fetchWithAuth: mocks.fetch,
}));

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <ContinueWatching />
      </QueryClientProvider>,
    ),
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const series = (tmdbId: number, extra: Record<string, unknown> = {}) => ({
  tmdbId,
  title: `Series ${tmdbId}`,
  posterUrl: "",
  seasonNumber: 1,
  episodeNumber: 3,
  watchedCount: 2,
  episodeCount: 8,
  ...extra,
});

describe("continue watching visibility", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.userId = "u1";
  });
  it.each([[[]], [null]])("hides the whole section when items is %j", async (items) => {
    mocks.fetch.mockResolvedValue(json({ items }));
    const { client, container } = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(container).toHaveTextContent("");
  });
  it.each([401, 503])("shows a load error with retry (HTTP %s)", async (status) => {
    mocks.fetch.mockResolvedValueOnce(json({}, status)).mockResolvedValue(json({ items: [series(42)] }));
    mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося завантажити серіали.");
    fireEvent.click(screen.getByRole("button", { name: "Спробувати ще" }));
    expect(await screen.findByRole("link", { name: "Series 42" })).toBeInTheDocument();
  });
  it("only appears after progress arrives and opens the selected series", async () => {
    let resolve!: (response: Response) => void;
    mocks.fetch.mockReturnValue(
      new Promise<Response>((r) => {
        resolve = r;
      }),
    );
    const { container } = mount();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(container).toHaveTextContent("");
    resolve(
      new Response(
        JSON.stringify({
          items: [
            {
              tmdbId: 42,
              title: "Series",
              seasonNumber: 1,
              episodeNumber: 3,
              watchedCount: 2,
              episodeCount: 8,
            },
          ],
        }),
      ),
    );
    const card = await screen.findByRole("link", { name: "Series" });
    expect(
      screen.getByRole("heading", { name: "Продовжити перегляд" }),
    ).toBeInTheDocument();
    expect(card).toHaveAttribute("href", "/title/tv/42");
    expect(card.querySelector("button")).toBeNull();
  });
  it("shows every series without a cap", async () => {
    mocks.fetch.mockResolvedValue(json({ items: Array.from({ length: 25 }, (_, i) => series(i + 1)) }));
    mount();
    await screen.findByRole("link", { name: "Series 25" });
    expect(screen.getAllByRole("button", { name: /^Позначити переглянутою/ })).toHaveLength(25);
  });
  it("offers no mark action for upcoming or unknown episodes", async () => {
    mocks.fetch.mockResolvedValue(
      json({
        items: [
          series(1, { availability: "upcoming", airDate: "2999-01-12" }),
          series(2, { availability: "unknown", title: "" }),
          series(3),
        ],
      }),
    );
    mount();
    const card = await screen.findByRole("link", { name: "Series 1" });
    expect(card).toHaveAccessibleDescription(/S1 E3.*Наступна серія.*Ще не вийшла · 12 січ. 2999/);
    expect(screen.getByRole("link", { name: "Серіал без назви" })).toHaveAccessibleDescription(
      /Не вдалося перевірити дату виходу/,
    );
    // The reason takes the place of the button, and focus never treats it as one.
    const reason = screen.getByText("Ще не вийшла · 12 січ. 2999");
    expect(reason).toHaveClass("continue-watching__wait");
    expect(reason).not.toHaveClass("continue-watching__mark");
    expect(screen.getAllByRole("button", { name: /^Позначити переглянутою/ })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Series 3" })).toHaveAccessibleDescription("Наступна серія: S1 E3");
  });
  it("says a release without a date is not out, and that a rewatch is one", async () => {
    mocks.fetch.mockResolvedValue(
      json({ items: [series(1, { availability: "upcoming" }), series(2, { rewatch: true })] }),
    );
    mount();
    const waiting = await screen.findByRole("link", { name: "Series 1" });
    expect(waiting).toHaveAccessibleDescription(/Ще не вийшла$/);
    expect(screen.getByRole("link", { name: "Series 2" })).toHaveAccessibleDescription(
      /Повторний перегляд/,
    );
  });
  it("keeps the progress block when the season length is unknown", async () => {
    mocks.fetch.mockResolvedValue(json({ items: [series(1, { episodeCount: 0, watchedCount: 3 })] }));
    mount();
    expect(await screen.findByRole("link", { name: "Series 1" })).toHaveTextContent(
      "Сезон 1 · переглянуто: 3",
    );
    expect(document.querySelector(".continue-watching__track")).toHaveClass(
      "continue-watching__track--unknown",
    );
    // No availability from an older backend: still markable.
    expect(screen.getByRole("button", { name: /^Позначити переглянутою/ })).toBeInTheDocument();
  });
  it("marks the shown episode, stays busy until the refetch ends and advances", async () => {
    let refetch!: (response: Response) => void;
    mocks.fetch
      .mockResolvedValueOnce(json({ items: [series(1), series(2)] }))
      .mockResolvedValueOnce(json({ status: "updated" }))
      .mockReturnValueOnce(new Promise<Response>((r) => (refetch = r)));
    const { client } = mount();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const button = await screen.findByRole("button", { name: "Позначити переглянутою: Series 2, сезон 1, серія 3" });
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(3));
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleName("Зберігаємо…");
    expect(screen.getAllByText("Зберігаємо…")).toHaveLength(1);
    fireEvent.click(button);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
    const [url, init, expectedUser] = mocks.fetch.mock.calls[1];
    expect(url).toBe("/api/episodes");
    expect(JSON.parse(init.body)).toEqual({ tmdbId: 2, seasonNumber: 1, episodeNumber: 3, watched: true });
    expect(expectedUser).toBe("u1");
    const row = document.querySelector(".continue-watching__row")!;
    row.scrollLeft = 120;
    refetch(json({ items: [series(2, { episodeNumber: 4 }), series(1)] }));
    const next = await screen.findByRole("button", { name: "Позначити переглянутою: Series 2, сезон 1, серія 4" });
    expect(await screen.findByText("Series 2: серію S1 E3 позначено переглянутою")).toBeInTheDocument();
    expect(next).toHaveAttribute("aria-disabled", "false");
    expect(next).toHaveFocus();
    expect(row.scrollLeft).toBe(0);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["episodes", "u1", 2] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["continue-watching", "u1"] });
  });
  it("keeps a marked series in view when it moves behind the watchable ones", async () => {
    mocks.fetch
      .mockResolvedValueOnce(json({ items: [series(1), series(2)] }))
      .mockResolvedValueOnce(json({ status: "updated" }))
      .mockResolvedValue(json({ items: [series(2), series(1, { episodeNumber: 4, availability: "upcoming" })] }));
    const { container } = mount();
    const button = await screen.findByRole("button", { name: /^Позначити переглянутою: Series 1/ });
    const row = container.querySelector(".continue-watching__row")!;
    row.scrollLeft = 120;
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByText("Series 1: серію S1 E3 позначено переглянутою")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Series 1" })).toHaveFocus();
    expect(row.scrollLeft).toBe(120);
  });
  it("removes a completed series, announces it and moves focus to the next card", async () => {
    mocks.fetch
      .mockResolvedValueOnce(json({ items: [series(1, { availability: "aired" }), series(2)] }))
      .mockResolvedValueOnce(json({ status: "updated" }))
      .mockResolvedValue(json({ items: [series(2)] }));
    mount();
    const button = await screen.findByRole("button", { name: /^Позначити переглянутою: Series 1/ });
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByText("Series 1: серіал переглянуто повністю")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Позначити переглянутою: Series 2/ })).toHaveFocus();
  });
  it("does not call a series finished when an older backend drops its card", async () => {
    mocks.fetch
      .mockResolvedValueOnce(json({ items: [series(1), series(2)] }))
      .mockResolvedValueOnce(json({ status: "updated" }))
      .mockResolvedValue(json({ items: [series(2)] }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^Позначити переглянутою: Series 1/ }));
    expect(await screen.findByText("Series 1: серію S1 E3 позначено переглянутою")).toBeInTheDocument();
    expect(screen.queryByText(/переглянуто повністю/)).not.toBeInTheDocument();
  });
  it("keeps the card and reports a failed mark", async () => {
    mocks.fetch.mockResolvedValueOnce(json({ items: [series(1)] })).mockRejectedValueOnce(new TypeError("offline"));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^Позначити переглянутою/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося зберегти. Спробуй ще раз.");
    expect(screen.getByRole("button", { name: /сезон 1, серія 3/ })).toHaveAttribute("aria-disabled", "false");
    const card = screen.getByRole("link", { name: "Series 1" });
    expect(card).toHaveTextContent("Не вдалося зберегти");
    expect(card).not.toContainElement(screen.getByRole("alert"));
  });
  it("asks for finished series", async () => {
    mocks.fetch.mockResolvedValue(json({ items: [] }));
    mount();
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled());
    expect(mocks.fetch.mock.calls[0][0]).toBe("/api/episodes/continue?finished=1");
  });
  it.each([
    [{}, "Наступна серія: S12 E124"],
    [{ rewatch: true }, "Повторний перегляд: S12 E124"],
  ])("names the next episode once, and its text opens without marking (%j)", async (extra, label) => {
    mocks.fetch.mockResolvedValue(json({ items: [series(1, { seasonNumber: 12, episodeNumber: 124, ...extra })] }));
    mount();
    const card = await screen.findByRole("link", { name: "Series 1" });
    expect(card).toHaveAccessibleDescription(label);
    expect(card).not.toHaveTextContent(/Наступна серія|Повторний перегляд/);
    // The footer is the only place that shows the episode code.
    expect(card.closest(".continue-watching__item")!.textContent!.match(/S12 E124/g)).toHaveLength(1);
    expect(document.querySelector(".continue-watching__next")!.closest("a")).toHaveAttribute("href", "/title/tv/1");
    // One series, one tab stop: the footer link is for the pointer.
    expect(document.querySelectorAll('.continue-watching__item a:not([tabindex="-1"])')).toHaveLength(1);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("shows a finished series with no episode and no action", async () => {
    mocks.fetch.mockResolvedValue(json({ items: [series(1, { finished: true, watchedCount: 8, episodeNumber: 8 })] }));
    mount();
    const card = await screen.findByRole("link", { name: "Series 1" });
    expect(card).toHaveAccessibleDescription("Серіал завершено Переглянуто");
    expect(card).toHaveTextContent("Сезон 1 · 8 з 8 серій");
    expect(card).not.toHaveTextContent(/S1 E8|Наступна серія/);
    expect(screen.queryByRole("button", { name: /^Позначити/ })).not.toBeInTheDocument();
    expect(screen.getByText("Переглянуто").closest("a")).toHaveAttribute("href", "/title/tv/1");
    // One series, one tab stop: the footer link is for the pointer.
    expect(document.querySelectorAll('.continue-watching__item a:not([tabindex="-1"])')).toHaveLength(1);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
  it("keeps a card finished by the last mark, announces it and focuses it", async () => {
    mocks.fetch
      .mockResolvedValueOnce(json({ items: [series(1, { availability: "aired" }), series(2)] }))
      .mockResolvedValueOnce(json({ status: "updated" }))
      .mockResolvedValue(json({ items: [series(2), series(1, { finished: true })] }));
    mount();
    const button = await screen.findByRole("button", { name: /^Позначити переглянутою: Series 1/ });
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByText("Series 1: серіал переглянуто повністю")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Series 1" })).toHaveFocus();
  });
  it("marks the same episode again after an error", async () => {
    mocks.fetch
      .mockResolvedValueOnce(json({ items: [series(1)] }))
      .mockResolvedValueOnce(json({}, 500))
      .mockResolvedValueOnce(json({ status: "updated" }))
      .mockResolvedValue(json({ items: [series(1, { episodeNumber: 4 })] }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: /^Позначити переглянутою/ }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /сезон 1, серія 3/ }));
    expect(await screen.findByRole("button", { name: /сезон 1, серія 4/ })).toBeInTheDocument();
    expect(JSON.parse(mocks.fetch.mock.calls[2][1].body)).toEqual(JSON.parse(mocks.fetch.mock.calls[1][1].body));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("never shows one account's cards to another", async () => {
    mocks.fetch.mockResolvedValueOnce(json({ items: [series(1)] })).mockResolvedValue(json({ items: [] }));
    const { client, rerender } = mount();
    await screen.findByRole("link", { name: "Series 1" });
    mocks.userId = "u2";
    rerender(
      <QueryClientProvider client={client}>
        <ContinueWatching />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("link", { name: "Series 1" })).not.toBeInTheDocument();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  // Two windows side by side: the document stays visible, so only `focus` fires.
  describe("coming back to a window that stayed visible", () => {
    let now = 0;
    beforeEach(() => {
      now = 10_000;
      vi.spyOn(performance, "now").mockImplementation(() => now);
    });
    afterEach(() => vi.restoreAllMocks());
    const finished = series(1, { finished: true, title: "Тиха гавань" });
    const settle = (client: QueryClient) => waitFor(() => expect(client.isFetching()).toBe(0));

    it("drops a finished card whose status was set in the other window", async () => {
      mocks.fetch.mockResolvedValueOnce(json({ items: [finished] })).mockResolvedValue(json({ items: [] }));
      mount();
      await screen.findByRole("link", { name: "Тиха гавань" });
      now += 5_000;
      fireEvent.focus(window);
      await waitFor(() => expect(screen.queryByRole("link", { name: "Тиха гавань" })).not.toBeInTheDocument());
      expect(mocks.fetch).toHaveBeenCalledTimes(2);
    });
    it.each([
      ["visibilitychange", "focus"],
      ["focus", "visibilitychange"],
    ])("asks once when a tab is shown again (%s, then %s)", async (first, second) => {
      mocks.fetch.mockImplementation(async () => json({ items: [finished] }));
      const { client } = mount();
      await screen.findByRole("link", { name: "Тиха гавань" });
      now += 5_000;
      act(() => {
        window.dispatchEvent(new Event(first));
        window.dispatchEvent(new Event(second));
      });
      await settle(client);
      expect(mocks.fetch).toHaveBeenCalledTimes(2);
    });
    it("does not ask again right after the row was loaded", async () => {
      mocks.fetch.mockImplementation(async () => json({ items: [finished] }));
      const { client } = mount();
      await screen.findByRole("link", { name: "Тиха гавань" });
      now += 500;
      fireEvent.focus(window);
      await settle(client);
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    });
    it("replaces a slow request that began before the person left", async () => {
      mocks.fetch
        .mockResolvedValueOnce(json({ items: [finished] }))
        .mockReturnValueOnce(new Promise<Response>(() => {}))
        .mockResolvedValue(json({ items: [] }));
      mount();
      await screen.findByRole("link", { name: "Тиха гавань" });
      now += 5_000;
      fireEvent.focus(window);
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
      now += 5_000;
      fireEvent.focus(window);
      await waitFor(() => expect(screen.queryByRole("link", { name: "Тиха гавань" })).not.toBeInTheDocument());
    });
    it("stops listening when the row is gone", async () => {
      mocks.fetch.mockImplementation(async () => json({ items: [finished] }));
      const { unmount } = mount();
      await screen.findByRole("link", { name: "Тиха гавань" });
      unmount();
      now += 5_000;
      fireEvent.focus(window);
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    });
  });
});
