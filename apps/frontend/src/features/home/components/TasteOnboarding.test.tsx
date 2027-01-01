import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HomeTasteSurvey, TasteOnboarding } from "./TasteOnboarding";
import { TASTE_PICKS_KEY, useTastePicks } from "../store/tastePicks";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), signedIn: true, query: "" }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: mocks.signedIn ? { id: "u1" } : null, accessToken: mocks.signedIn ? "token" : null }),
  fetchWithAuth: mocks.fetch,
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(mocks.query) }));
vi.mock("../../../shared/lib/analytics", () => ({ track: vi.fn() }));

const status = { stage: "genre", completed: false, genreComparisons: 0, countryComparisons: 0, targetComparisons: 8 };
function mount(emphasis: "inline" | "overlay" = "overlay") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { client, ...render(<QueryClientProvider client={client}><TasteOnboarding emphasis={emphasis} /></QueryClientProvider>) };
}

describe("optional taste onboarding", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.signedIn = true;
    mocks.query = "";
    localStorage.clear();
    useTastePicks.setState({ items: [], transfer: undefined, isRead: false, storageUnavailable: false });
  });

  it("lets a signed-in viewer defer the inline survey", async () => {
    let snoozed = false;
    mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        snoozed = true;
      }
      const next = snoozed ? { ...status, snoozedUntil: "2999-01-01T00:00:00Z" } : status;
      return new Response(JSON.stringify(url.endsWith("onboarding") ? next :
        url.includes("/next") ? { kind: "genre", left: "action", right: "comedy", round: 1 } : { items: [] }));
    });
    const { container } = mount("inline");
    const later = await screen.findByRole("button", { name: "Нагадати завтра" });
    expect(container.querySelector(".taste-onboarding-shell--overlay")).toBeNull();
    fireEvent.click(later);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it.each([
    ["", "feed"],
    ["taste=1", "top"],
  ])("with the query '%s' shows the home survey once, in the %s place", async (query, place) => {
    mocks.query = query;
    mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(
      url.endsWith("onboarding") ? status :
      url.includes("/next") ? { kind: "genre", left: "action", right: "comedy", round: 1 } : { items: [] })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <div data-testid="top"><HomeTasteSurvey place="top" /></div>
        <div data-testid="feed"><HomeTasteSurvey place="feed" /></div>
      </QueryClientProvider>,
    );
    const heading = await screen.findByRole("heading", { name: "Зробимо рекомендації твоїми" });
    expect(screen.getByTestId(place)).toContainElement(heading);
  });

  it("hides missing status data after a successful request", async () => {
    mocks.fetch.mockImplementation(async () => new Response("{}"));
    const { client, container } = mount("inline");
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(container).toBeEmptyDOMElement();
  });

  it.each([401, 500, 503])("does not show an error panel on the home page for HTTP %s", async (code) => {
    mocks.fetch.mockImplementation(async () => new Response("{}", { status: code }));
    const { container, client } = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("hides an unusable tournament even if onboarding status is available", async () => {
    mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(url.endsWith("onboarding") ? status : {}), { status: url.endsWith("onboarding") ? 200 : 503 }));
    const { container, client } = mount();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(container).toBeEmptyDOMElement();
  });

  it("does not fetch for guests", async () => {
    mocks.signedIn = false;
    const { container } = mount();
    expect(container).toBeEmptyDOMElement();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("shows usable choices after recovery and scopes requests to the account", async () => {
    mocks.fetch.mockImplementation(async (url: string) => new Response(JSON.stringify(
      url.endsWith("onboarding") ? status : url.includes("/next") ? { kind: "genre", left: "action", right: "comedy", round: 1 } : { items: [] }
    )));
    mount();
    expect(await screen.findByRole("button", { name: "Бойовик" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Комедія" })).toBeInTheDocument();
    expect(mocks.fetch.mock.calls.every((call) => call[2] === "u1")).toBe(true);
  });

  describe("after picking three titles as a guest", () => {
    const mark = (userId = "u1") =>
      localStorage.setItem(TASTE_PICKS_KEY, JSON.stringify({ v: 1, items: [], transfer: { state: "sent", userId, at: Date.now() } }));
    const posts = () => mocks.fetch.mock.calls.filter((call) => call[1]?.method === "POST").map((call) => JSON.parse(call[1].body as string));
    const answer = (post: () => Response) =>
      mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") return post();
        return new Response(JSON.stringify(url.endsWith("onboarding") ? status : url.includes("/next") ? { kind: "genre", left: "action", right: "comedy", round: 1 } : { items: [] }));
      });

    it("does not ask, puts the step off for 90 days and drops the mark", async () => {
      mark();
      // The server remembers it: later reads say so too.
      const snoozed = { ...status, snoozedUntil: "2999-01-01T00:00:00Z" };
      let stored = false;
      mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        stored ||= init?.method === "POST";
        return new Response(JSON.stringify(url.endsWith("onboarding") ? (stored ? snoozed : status) : url.includes("/next") ? { kind: "genre", left: "action", right: "comedy", round: 1 } : { items: [] }));
      });
      const { container } = mount();
      await waitFor(() => expect(localStorage.getItem(TASTE_PICKS_KEY)).toBeNull());
      expect(posts()).toEqual([{ action: "snooze", days: 90 }]);
      expect(container).toBeEmptyDOMElement();
    });

    it("keeps the mark, and stays hidden, when the server did not take it", async () => {
      mark();
      answer(() => new Response("{}", { status: 500 }));
      const { container, client } = mount();
      await waitFor(() => expect(posts()).toHaveLength(1));
      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(container).toBeEmptyDOMElement();
      expect(localStorage.getItem(TASTE_PICKS_KEY)).not.toBeNull();
      expect(posts()).toHaveLength(1);
    });

    it.each([["another account's picks", "u2", ""], ["a calibration opened on purpose", "u1", "taste=1"]])("still asks for %s", async (_name, userId, query) => {
      mark(userId);
      mocks.query = query;
      answer(() => new Response("{}"));
      mount();
      expect(await screen.findByRole("button", { name: "Бойовик" })).toBeInTheDocument();
      expect(posts()).toEqual([]);
    });
  });
});
