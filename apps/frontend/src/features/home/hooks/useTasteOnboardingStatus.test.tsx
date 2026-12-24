import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useTasteOnboardingStatus } from "./useTasteOnboardingStatus";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: { id: "u1" }, accessToken: "token" }),
  fetchWithAuth: mocks.fetch,
}));

describe("taste feedback", () => {
  // Feedback saves a status on the backend, which decides whether a finished series stays on home.
  it("reloads the continue watching strip", async () => {
    mocks.fetch.mockImplementation(async () => new Response("{}"));
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useTasteOnboardingStatus(), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await act(async () => {
      result.current.sendFeedback({ tmdbId: 1, mediaType: "tv", title: "Тиха гавань", sentiment: "liked" });
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["continue-watching", "u1"] }));
  });
});
