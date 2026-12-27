import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useResultSaves } from "../store/resultSaves";
import { ResultSaveNotice } from "./ResultSaveNotice";

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "me" } }),
  fetchWithAuth: api.fetch,
}));

const body = JSON.stringify({ gameId: "year", score: 7 });

beforeEach(() => {
  api.fetch.mockReset();
  useResultSaves.setState({ failed: [] });
});

it("keeps a lost result and sends it again only when asked", async () => {
  api.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ResultSaveNotice />
    </QueryClientProvider>,
  );
  await act(async () => {
    await useResultSaves.getState().save({ userId: "me", body });
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Спробуй ще раз");
  expect(api.fetch).toHaveBeenCalledTimes(1);

  api.fetch.mockResolvedValueOnce(new Response("{}"));
  fireEvent.click(screen.getByRole("button", { name: "Зберегти ще раз" }));

  expect(await screen.findByRole("status")).toHaveFocus();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(api.fetch.mock.calls.map(([, init]) => init.body)).toEqual([body, body]);
});
