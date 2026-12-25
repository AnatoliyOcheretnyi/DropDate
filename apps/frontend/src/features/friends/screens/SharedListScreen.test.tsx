import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ActivityPage from "../../../../app/friends/activity/page";
import { SharedListScreen } from "./SharedListScreen";
import { AddToSharedList } from "../../titleDetails/components/AddToSharedList";

afterEach(() => {
  vi.unstubAllGlobals();
});

const api = vi.hoisted(() => ({
  userId: "alice",
  isLoading: false,
  items: vi.fn(),
  lists: vi.fn(),
}));

vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({
    user: api.userId ? { id: api.userId } : null,
    accessToken: api.userId,
    isLoading: api.isLoading,
  }),
  fetchWithAuth: (url: string, init: RequestInit, userId: string) =>
    url === "/api/social/lists" ? api.lists(userId) : api.items(url, init, userId),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ savedCount: 0 }),
}));
vi.mock("../hooks/useFriends", () => ({
  useFriends: () => ({ friends: [{ user: { id: "b", username: "Друг" } }] }),
}));
vi.mock("../components/FriendActivityFeed", () => ({ FriendActivityFeed: () => null }));

const list = { ID: "a", Name: "Вечір", Visibility: "public", ShareToken: "token" };
const movie = { ID: "1", TMDBID: 12, MediaType: "movie", Title: "Кіно" };
const reply = (items: unknown) => ({ ok: true, json: async () => ({ items }) });

function mount(children: ReactNode = <SharedListScreen listId="a" />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(children, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

beforeEach(() => {
  api.userId = "alice";
  api.isLoading = false;
  api.lists.mockReset().mockResolvedValue(reply([list]));
  api.items.mockReset().mockResolvedValue(reply([movie]));
});

it("loads both resources and keeps server order and title links without posters", async () => {
  api.items.mockResolvedValue(reply([
    { ID: "2", TMDBID: 9, MediaType: "tv", Title: "Серіал" },
    movie,
  ]));
  mount();
  expect(screen.getByText("Завантажуємо…")).toBeInTheDocument();
  expect(await screen.findByText("Вечір")).toBeInTheDocument();
  await screen.findByText("Кіно");
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/friends/activity?tab=lists", "/title/tv/9", "/title/movie/12",
  ]);
  expect(api.items).toHaveBeenCalledWith(
    "/api/social/lists/items?listId=a", expect.anything(), "alice",
  );
});

it.each([{ items: null }, { items: [] }])("handles empty items %j and missing list metadata", async ({ items }) => {
  api.lists.mockResolvedValue(reply(null));
  api.items.mockResolvedValue(reply(items));
  mount();
  expect(await screen.findByText("У списку ще нічого немає. Додай фільм чи серіал зі сторінки тайтла.")).toBeInTheDocument();
  expect(screen.getByText("Спільний список")).toBeInTheDocument();
});

it("shows refusal without retry", async () => {
  api.items.mockResolvedValue({ ok: false, status: 403 });
  mount();
  expect(await screen.findByText("У тебе немає доступу до цього списку.")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});

it.each(["network", "500"])("retries a %s failure", async (failure) => {
  if (failure === "network") api.items.mockRejectedValueOnce(new Error("offline"));
  else api.items.mockResolvedValueOnce({ ok: false, status: 500 });
  mount();
  expect(await screen.findByText("Не вдалося завантажити список.")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Спробувати ще раз"));
  expect(await screen.findByText("Кіно")).toBeInTheDocument();
  expect(api.items).toHaveBeenCalledTimes(2);
});

it("shows loading until the session is restored on direct open", async () => {
  api.userId = "";
  api.isLoading = true;
  const view = mount();
  expect(screen.getByText("Завантажуємо…")).toBeInTheDocument();
  expect(screen.queryByText("Увійди, щоб побачити список.")).toBeNull();
  expect(api.items).not.toHaveBeenCalled();
  expect(api.lists).not.toHaveBeenCalled();

  api.userId = "alice";
  api.isLoading = false;
  view.rerender(<SharedListScreen listId="a" />);
  expect(await screen.findByText("Кіно")).toBeInTheDocument();
});

it("requires login before fetching", () => {
  api.userId = "";
  mount();
  expect(screen.getByText("Увійди, щоб побачити список.")).toBeInTheDocument();
  expect(api.items).not.toHaveBeenCalled();
  expect(api.lists).not.toHaveBeenCalled();
});

it("refreshes on return and isolates accounts", async () => {
  api.items.mockResolvedValueOnce(reply(null));
  const view = mount();
  await screen.findByText(/У списку ще/);
  view.rerender(null);
  view.rerender(<SharedListScreen listId="a" />);
  await screen.findByText("Кіно");
  api.userId = "bob";
  api.lists.mockResolvedValue(reply([]));
  api.items.mockResolvedValue(reply([]));
  view.rerender(<SharedListScreen listId="a" />);
  expect(screen.queryByText("Кіно")).toBeNull();
  expect(screen.queryByText("Вечір")).toBeNull();
  await screen.findByText(/У списку ще/);
});

it("opens the lists tab with separate public and invite controls", async () => {
  api.lists.mockResolvedValue(reply([
    list,
    { ID: "b", Name: "Другий", Visibility: "friends" },
    { ID: "c", Name: "Третій", Visibility: "private" },
  ]));
  mount(<ActivityPage searchParams={{ tab: "lists" }} />);
  const link = await screen.findByRole("link", { name: "Вечір" });
  expect(link).toHaveAttribute("href", "/friends/lists/a");
  expect(screen.getByText("Публічне посилання")).toHaveAttribute("href", "/shared/token");
  for (const label of ["Приватний", "Для друзів", "Публічний"]) {
    expect(screen.getAllByText(label)).toHaveLength(2);
  }
  const invite = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", invite);
  const select = screen.getAllByDisplayValue("Додати друга")[0];
  const button = screen.getAllByRole("button", { name: "+" })[0];
  expect(select.closest("a")).toBeNull();
  expect(button.closest("a")).toBeNull();
  fireEvent.change(select, { target: { value: "b" } });
  fireEvent.click(button);
  expect(invite).toHaveBeenCalledWith(
    "/api/social/lists/members", expect.objectContaining({ method: "POST" }),
  );
});

it("refreshes the open list after adding a title", async () => {
  api.items.mockResolvedValueOnce(reply(null));
  mount(
    <>
      <SharedListScreen listId="a" />
      <AddToSharedList details={{ id: 12, title: movie.Title, mediaType: "movie" }} />
    </>,
  );
  await screen.findByText(/У списку ще/);
  const select = await screen.findByRole("combobox");
  fireEvent.change(select, { target: { value: "a" } });
  expect(await screen.findByRole("link", { name: movie.Title })).toBeInTheDocument();
  expect(api.items).toHaveBeenNthCalledWith(
    2, "/api/social/lists/items?listId=a", expect.objectContaining({ method: "POST" }), "alice",
  );
});

it("ignores a late response when navigating between lists", async () => {
  let finish!: (value: ReturnType<typeof reply>) => void;
  api.items.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const view = mount();
  view.rerender(<SharedListScreen listId="b" />);
  await screen.findByText(movie.Title);
  finish(reply([]));
  expect(screen.getByText(movie.Title)).toBeInTheDocument();
  expect(api.items.mock.calls[0][1].signal.aborted).toBe(true);
});

it("keeps loaded titles visible during a background refresh", async () => {
  const view = mount();
  await screen.findByText(movie.Title);
  api.items.mockReturnValueOnce(new Promise(() => {}));
  view.rerender(null);
  view.rerender(<SharedListScreen listId="a" />);
  expect(api.items).toHaveBeenCalledTimes(2);
  expect(screen.getByText(movie.Title)).toBeInTheDocument();
  expect(screen.queryByText("Завантажуємо…")).toBeNull();
});
