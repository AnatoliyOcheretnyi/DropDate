import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { sendFriendRequest } from "../api/friendsApi";
import { FriendRequestRow } from "./FriendRequestRow";
import { FriendSearchBar } from "./FriendSearchBar";

const request = vi.hoisted(() => vi.fn());
vi.mock("../../../shared/state/auth", () => ({ fetchWithAuth: request }));

afterEach(cleanup);

const stranger = { id: "u1", username: "", email: "" };

const search = (user: typeof stranger, onSendRequest = vi.fn()) => (
  <FriendSearchBar
    query=" noname@example.test "
    onQueryChange={() => {}}
    results={[{ user, status: "none" }]}
    isSearching={false}
    hasSearched
    minQueryLength={3}
    onSendRequest={onSendRequest}
    onViewRequests={() => {}}
  />
);

const emptyLines = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("span:not([aria-hidden])")).filter(
    (node) => node.textContent === "" && node.children.length === 0,
  );

it("shows a request from a person without username and e-mail", () => {
  const { container } = render(
    <FriendRequestRow
      friendship={{
        id: "f1",
        status: "pending",
        createdAt: "",
        user: stranger,
        savedTitles: 0,
        mutualTitles: 0,
      }}
      direction="incoming"
    />,
  );

  expect(screen.getByText("Користувач").tagName).toBe("STRONG");
  expect(emptyLines(container)).toEqual([]);
});

it("sends the typed text and the id for a person without username", async () => {
  const onSendRequest = vi.fn().mockResolvedValue(undefined);
  const { container } = render(search(stranger, onSendRequest));
  fireEvent.focus(screen.getByRole("textbox"));

  expect(screen.getByText("Користувач").tagName).toBe("STRONG");
  expect(emptyLines(container)).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Додати" }));
  await waitFor(() =>
    expect(onSendRequest).toHaveBeenCalledWith({
      query: "noname@example.test",
      userId: "u1",
    }),
  );
});

it("sends the username when there is one", async () => {
  const onSendRequest = vi.fn().mockResolvedValue(undefined);
  render(search({ ...stranger, username: "ann" }, onSendRequest));
  fireEvent.focus(screen.getByRole("textbox"));

  fireEvent.click(screen.getByRole("button", { name: "Додати" }));
  await waitFor(() =>
    expect(onSendRequest).toHaveBeenCalledWith({ query: "ann", userId: "u1" }),
  );
});

it("posts query and userId", async () => {
  request.mockResolvedValue(new Response("{}"));

  await sendFriendRequest("me", { query: "ann", userId: "u1" });

  const [url, init, user] = request.mock.calls[0];
  expect([url, init.method, user]).toEqual(["/api/friends/requests", "POST", "me"]);
  expect(init.wake).toBeUndefined();
  expect(JSON.parse(init.body)).toEqual({ query: "ann", userId: "u1" });
});
