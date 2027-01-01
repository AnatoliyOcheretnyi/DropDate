import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestApi } from "../../shared/api/http";
import { webQueryClient } from "../../shared/api/queryClient";
import { AuthProvider } from "../../shared/state/auth";
import { DiscoverySection } from "../home/components/DiscoverySection";
import { readGuestSaves, useGuestSaves } from "./store/guestSaves";

vi.mock("../../shared/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../../shared/api/http", () => ({
  webApi: { post: vi.fn(), request: vi.fn() },
  requestApi: vi.fn(),
}));

beforeEach(() => {
  localStorage.clear();
  useGuestSaves.setState({
    items: [],
    owner: undefined,
    isRead: false,
    limitReached: false,
    storageUnavailable: false,
  });
  vi.mocked(requestApi).mockResolvedValue({
    ok: false,
    status: 401,
    payload: {},
  } as never);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("saves and unsaves from a home card without asking a guest to sign in", async () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={webQueryClient}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
  render(
    <DiscoverySection
      recommendations={[]}
      fallbackItems={[{ id: 21, mediaType: "movie", title: "Прем’єра" }]}
      isLoading={false}
      isRefreshing={false}
      onRefresh={() => {}}
      onFeedback={async () => true}
      onExclude={() => {}}
      exhausted={false}
      onRestart={() => {}}
      error={null}
      novelty={40}
      onNovelty={() => {}}
    />,
    { wrapper },
  );
  const save = await screen.findByRole("button", { name: "+ Зберегти" });
  await vi.waitFor(() =>
    expect((save as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(save);
  expect(
    await screen.findByRole("button", { name: "Збережено ✓" }),
  ).toBeTruthy();
  expect(readGuestSaves()).toMatchObject([
    { tmdbId: 21, listTypes: ["watchlist"] },
  ]);
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Збережено ✓" }));
  await vi.waitFor(() => expect(readGuestSaves()).toEqual([]));
});
