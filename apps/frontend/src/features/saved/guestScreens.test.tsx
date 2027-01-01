import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requestApi, webApi } from "../../shared/api/http";
import { webQueryClient } from "../../shared/api/queryClient";
import { AuthProvider, useAuth } from "../../shared/state/auth";
import { CalendarScreen } from "../calendar/screens/CalendarScreen";
import { GameFinds } from "../games/components/GameFinds";
import { WheelScreen } from "../games/screens/WheelScreen";
import { HomeCalendar } from "../home/components/HomeCalendar";
import { useWeekAhead } from "../home/hooks/useWeekAhead";
import { TitleDetailsScreen } from "../titleDetails/screens/TitleDetailsScreen";
import { GuestSaveNotice } from "./components/GuestSaveNotice";
import { SavedScreen } from "./screens/SavedScreen";
import {
  queueGuestSave,
  readGuestSaves,
  useGuestSaves,
} from "./store/guestSaves";

vi.mock("../../shared/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/search",
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ mediaType: "movie", id: "7" }),
  // A guest's calendar opens on all premieres; these tests are about their own.
  useSearchParams: () => new URLSearchParams("view=my"),
}));
vi.mock("../../shared/api/http", () => ({
  webApi: { post: vi.fn(), request: vi.fn() },
  requestApi: vi.fn(),
}));
vi.mock("../../widgets/Header", () => ({ Header: () => null }));
vi.mock("../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../games/components/GameShell", () => ({
  GameShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../people/hooks/useFollowedPeople", () => ({
  useFollowedPeople: () => ({ people: [] }),
}));
vi.mock("../../shared/hooks/useSuggestions", () => ({
  useSuggestions: () => ({ suggestions: [], isFetching: false }),
}));
vi.mock("../titleDetails/api/detailsApi", () => ({
  fetchDetails: async () => ({
    ok: true,
    payload: {
      details: {
        id: 7,
        mediaType: "movie",
        title: "Прем’єра",
        overview: "Опис",
        releaseDate: "2027-01-15",
        status: "Planned",
      },
    },
  }),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={webQueryClient}>{children}</QueryClientProvider>
);
const show = (node: ReactNode) => render(node, { wrapper });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-12T12:00:00Z") });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // The public premieres are not what these tests are about.
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
  localStorage.clear();
  useGuestSaves.setState({ items: [], owner: undefined, isRead: false });
  vi.mocked(requestApi).mockImplementation((async (config: {
    data: { items: { clientId: string }[] };
  }) => ({
    ok: true,
    status: 200,
    payload: {
      results: config.data.items.map(({ clientId }) => ({
        clientId,
        info: { nextRelease: "2027-01-15" },
      })),
    },
  })) as never);
  webQueryClient.clear();
  vi.mocked(webApi.post).mockResolvedValueOnce({ status: 401, data: {} });
  const view = render(<AuthProvider>{null}</AuthProvider>);
  const auth = renderHook(() => useAuth()).result;
  await waitFor(() => expect(auth.current.isLoading).toBe(false));
  view.unmount();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("carries an upcoming film saved from a card to every screen", async () => {
  show(
    <>
      <GuestSaveNotice />
      <GameFinds
        heading="Знахідки"
        titles={[{ tmdbId: 7, mediaType: "movie", title: "Прем’єра" }]}
      />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "+ Хочу подивитись" }));

  expect(screen.getByRole("button", { name: "✓ У «Хочу»" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await waitFor(() =>
    expect(readGuestSaves()[0]).toMatchObject({
      nextRelease: "2027-01-15",
      status: "upcoming",
    }),
  );

  const week = renderHook(() => useWeekAhead(), { wrapper }).result;
  expect(week.current.days.flatMap((day) => day.events)).toMatchObject([
    { title: "Прем’єра" },
  ]);
  cleanup();

  show(<SavedScreen />);
  expect(screen.getAllByText("Прем’єра").length).toBeGreaterThan(0);
  expect(screen.queryByText("Завершені")).not.toBeInTheDocument();
  cleanup();

  show(<CalendarScreen />);
  expect(screen.queryByText("Календар поки порожній")).not.toBeInTheDocument();
  expect(screen.getAllByText("Прем’єра").length).toBeGreaterThan(0);
  cleanup();

  show(<WheelScreen />);
  expect(screen.getByText("У колесі: 1 з 1")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Уже вийшли" }));
  expect(screen.getByText("У колесі: 0 з 1")).toBeInTheDocument();
});

it("tells a guest on the home page what is tracked, not to sign in", async () => {
  show(<HomeCalendar isSignedIn={false} />);
  expect(await screen.findByText(/Ти ще ні за чим не стежиш/)).toBeVisible();
  expect(screen.queryByText(/Увійди/)).not.toBeInTheDocument();

  act(() => {
    queueGuestSave(
      {
        tmdbId: 7,
        mediaType: "movie",
        title: "Прем’єра",
        status: "upcoming",
        nextRelease: "2027-01-15",
      },
      ["watchlist"],
    );
  });

  expect(
    screen.getByText(/^Ти стежиш за 1 фільмом чи серіалом — найближчий реліз/),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Мій список" })).toHaveAttribute(
    "href",
    "/saved",
  );
});

it("lets a guest remove a title from «Мій список», with no rating offered", async () => {
  queueGuestSave(
    {
      tmdbId: 7,
      mediaType: "movie",
      title: "Прем’єра",
      status: "released",
      nextRelease: "2026-01-01",
    },
    ["liked"],
  );
  show(<SavedScreen />);
  expect(screen.getByRole("tab", { name: /Сподобалось/ })).toBeEnabled();
  expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: /Прибрати/ })[0]);
  expect(readGuestSaves()).toEqual([]);
});

it("keeps the choice on the title page and shows list buttons, not a rating", async () => {
  show(<TitleDetailsScreen />);
  const buttons = () => screen.getAllByRole("button", { name: /Сподобалось/ });
  await waitFor(() => expect(buttons().length).toBeGreaterThan(0));
  fireEvent.click(buttons()[0]);
  expect(readGuestSaves()[0].listTypes).toEqual(["liked"]);
  for (const button of buttons().filter((b) => b.hasAttribute("aria-pressed")))
    expect(button).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByText("Твоя оцінка")).not.toBeInTheDocument();

  // One set of list buttons, and no personal panel without an account.
  expect(screen.queryByText("Моя бібліотека")).not.toBeInTheDocument();
  expect(buttons()).toHaveLength(1);
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: /Скасувати|Повернути/ }),
    );
  });
  expect(readGuestSaves()).toEqual([]);
});
