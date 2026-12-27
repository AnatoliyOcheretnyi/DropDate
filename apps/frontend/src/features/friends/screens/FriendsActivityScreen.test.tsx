import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { FriendsActivityScreen } from "./FriendsActivityScreen";

const api = vi.hoisted(() => ({ lists: vi.fn(), invite: vi.fn() }));

vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "alice" }, accessToken: "token" }),
  fetchWithAuth: (url: string, init: RequestInit, userId: string) => {
    if (url === "/api/social/lists/members") return api.invite(url, init, userId);
    if (url === "/api/social/lists") return api.lists();
    return Promise.resolve({ ok: true, json: async () => ({ items: [] }) });
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ savedCount: 0 }),
}));
vi.mock("../hooks/useFriends", () => ({
  useFriends: () => ({ friends: [{ user: { id: "f", username: "Друг" } }] }),
}));
vi.mock("../components/FriendActivityFeed", () => ({ FriendActivityFeed: () => null }));

const lists = [
  { ID: "a", Name: "Вечір", Visibility: "friends" },
  { ID: "b", Name: "Другий", Visibility: "private" },
];
const failure = "Не вдалося додати друга. Спробуй ще раз.";

beforeEach(() => {
  api.lists.mockReset().mockResolvedValue({ ok: true, json: async () => ({ items: lists }) });
  api.invite.mockReset().mockResolvedValue({ ok: true });
  // Calls that bypass the mock must not reach the network.
  vi.stubGlobal("fetch", api.invite);
});

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FriendsActivityScreen initialTab="lists" />
    </QueryClientProvider>,
  );
  await screen.findByRole("link", { name: "Вечір" });
  // The first two comboboxes after the visibility one belong to the cards.
  const [, first, second] = screen.getAllByRole<HTMLSelectElement>("combobox");
  const add = (name: string) =>
    screen.getByRole<HTMLButtonElement>("button", { name: `Додати друга до списку «${name}»` });
  return { first, second, add };
}

const choose = (select: HTMLSelectElement) =>
  fireEvent.change(select, { target: { value: "f" } });

it("keeps the choice inside one card and names the list on its controls", async () => {
  const { first, second, add } = await mount();
  choose(first);
  expect(first).toHaveValue("f");
  expect(second).toHaveValue("");
  expect(add("Вечір")).toBeEnabled();
  expect(add("Другий")).toBeDisabled();
  expect(first).toHaveAccessibleName("Друг для списку «Вечір»");
});

it.each([403, 500, "network"])("reports a %s failure and keeps the choice for a retry", async (kind) => {
  if (kind === "network") api.invite.mockRejectedValueOnce(new TypeError("offline"));
  else api.invite.mockResolvedValueOnce({ ok: false, status: kind });
  const { first, add } = await mount();
  choose(first);
  add("Вечір").focus();
  fireEvent.click(add("Вечір"));
  expect(await screen.findByRole("alert")).toHaveTextContent(failure);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(first).toHaveValue("f");
  expect(add("Вечір")).toBeEnabled();
  expect(add("Вечір")).toHaveFocus();

  fireEvent.click(add("Вечір"));
  await waitFor(() => expect(first).toHaveValue(""));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(api.invite).toHaveBeenCalledTimes(2);
});

it("fails with a message while offline instead of waiting in a queue", async () => {
  api.invite.mockRejectedValueOnce(new TypeError("offline"));
  const { first, add } = await mount();
  choose(first);
  onlineManager.setOnline(false);
  try {
    fireEvent.click(add("Вечір"));
    expect(await screen.findByRole("alert")).toHaveTextContent(failure);
    expect(first).toHaveValue("f");
    expect(add("Вечір")).toBeEnabled();
  } finally {
    onlineManager.setOnline(true);
  }
});

it("drops the error when the choice changes", async () => {
  api.invite.mockResolvedValueOnce({ ok: false, status: 500 });
  const { first, add } = await mount();
  choose(first);
  fireEvent.click(add("Вечір"));
  await screen.findByRole("alert");
  fireEvent.change(first, { target: { value: "" } });
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("sends one request while it is pending and clears only its own card", async () => {
  let finish!: (value: { ok: boolean }) => void;
  api.invite.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const { first, second, add } = await mount();
  choose(first);
  choose(second);
  add("Вечір").focus();
  fireEvent.click(add("Вечір"));
  await waitFor(() => expect(add("Вечір")).toBeDisabled());
  expect(first).toBeDisabled();
  fireEvent.click(add("Вечір"));
  expect(api.invite).toHaveBeenCalledTimes(1);
  expect(add("Другий")).toBeEnabled();
  expect(api.invite).toHaveBeenCalledWith(
    "/api/social/lists/members",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ listId: "a", userId: "f", role: "editor" }),
    }),
    "alice",
  );

  finish({ ok: true });
  await waitFor(() => expect(first).toHaveValue(""));
  expect(second).toHaveValue("f");
  expect(first).toHaveFocus();
  expect(add("Вечір")).toBeDisabled();
  await waitFor(() => expect(api.lists).toHaveBeenCalledTimes(2));
});

it("says a list was not created and keeps the typed name", async () => {
  await mount();
  api.lists.mockRejectedValueOnce(new TypeError("offline"));
  const name = screen.getByRole("textbox");
  fireEvent.change(name, { target: { value: "Вечір п'ятниці" } });
  fireEvent.click(screen.getByRole("button", { name: "Створити" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Не вдалося створити список. Спробуй ще раз.");
  expect(name).toHaveValue("Вечір п'ятниці");
});
