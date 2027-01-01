import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SearchScreen } from "./SearchScreen";

const { params, search, popular, navigation, suggest } = vi.hoisted(() => ({
  navigation: { pathname: "/search" },
  suggest: vi.fn(() => ({ suggestions: [] })),
  params: new URLSearchParams(),
  search: vi.fn(),
  popular: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => params,
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../api/searchApi", () => ({ fetchSearchResults: search }));
vi.mock("../../../shared/api/backendFetch", () => ({ backendFetch: popular }));
vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: React.PropsWithChildren) => children,
}));
vi.mock("../../saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ saved: [], getListTypes: () => [] }),
}));
vi.mock("../../../shared/hooks/useSuggestions", () => ({
  useSuggestions: suggest,
}));
vi.mock("../../../shared/ui/PosterCard", () => ({
  PosterCard: ({ item }: { item: { title: string } }) => <div>{item.title}</div>,
}));

const film = { id: 1, title: "Початок", mediaType: "movie" };
function mount(url: string) {
  params.delete("query");
  params.delete("q");
  new URLSearchParams(url).forEach((value, key) => params.set(key, value));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><SearchScreen /></QueryClientProvider>);
}

it("keeps /vibe?q= descriptions out of header title search", () => {
  navigation.pathname = "/vibe";
  search.mockClear();
  suggest.mockClear();
  try {
    mount("q=повільна+драма");
    expect(search).not.toHaveBeenCalled();
    expect(suggest).toHaveBeenCalledWith("", null, expect.any(Function));
    expect(screen.getByRole("textbox")).toHaveValue("");
  } finally {
    navigation.pathname = "/search";
  }
});

it.each(["", "q=+", "query="])("offers discovery for %s", async (url) => {
  popular.mockResolvedValue({ ok: true, json: async () => ({ movies: [film] }) });
  mount(url);
  expect(await screen.findByText(film.title)).toBeInTheDocument();
  expect(popular).toHaveBeenCalledWith("/api/popular?limit=10", expect.anything());
  expect(screen.getByText("За настроєм")).toHaveAttribute("href", "/mood");
  expect(screen.getByText("Описати словами")).toHaveAttribute("href", "/vibe");
  expect(screen.queryByRole("combobox")).toBeNull();
});

it.each(["q=", "query=", "query=+&q=", "q=other&query="])("carries the submitted phrase from %s", async (prefix) => {
  const phrase = "Місто & ніч + ?";
  search.mockResolvedValue({ ok: true, payload: { results: [], page: 1 } });
  mount(prefix + encodeURIComponent(phrase));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Інше" } });
  expect(await screen.findByText("Описати словами")).toHaveAttribute(
    "href", "/vibe?q=" + encodeURIComponent(phrase)
  );
  expect(screen.queryByRole("combobox")).toBeNull();
});

it.each([1, 2])(
  "shows controls for %i titles",
  async (count) => {
    const items = [film, { ...film, id: 2, title: "Темрява", mediaType: "tv" }].slice(0, count);
    search.mockResolvedValue({ ok: true, payload: { results: items, page: 1 } });
    mount("q=test");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(await screen.findByRole("combobox")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Лише серіали"));
    expect(screen.queryByText(film.title)).toBeNull();
    expect(screen.getByText(count === 1 ? /За цим фільтром/ : "Темрява")).toBeInTheDocument();
    expect(screen.queryByText("Описати словами")).toBeNull();
  }
);

it.each([true, false])("keeps discovery without popular titles (ok=%s)", async (ok) => {
  popular.mockResolvedValue({ ok, json: async () => ({ movies: [] }) });
  mount("");
  expect(await screen.findByText(/Популярні назви зараз недоступні/, {}, { timeout: 4000 })).toBeInTheDocument();
  expect(screen.getByText("За настроєм")).toBeInTheDocument();
});

it("distinguishes a refused search from a miss", async () => {
  search.mockResolvedValue({ ok: false });
  mount("q=test");
  expect(await screen.findByText("Не вдалося отримати результати.")).toBeInTheDocument();
  expect(screen.queryByText("Описати словами")).toBeNull();
});

it.each([{ people: [{ id: 1, name: "Іван" }] }, { person: { name: "Іван" }, personTitles: [film] }])(
  "counts matches outside the title grid",
  async (extra) => {
    search.mockResolvedValue({ ok: true, payload: { results: [], ...extra } });
    mount("query=Ivan");
    expect(await screen.findByText(/Іван/)).toBeInTheDocument();
    expect(screen.queryByText("Описати словами")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  }
);
