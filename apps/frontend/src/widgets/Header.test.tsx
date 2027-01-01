import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Header } from "./Header";

const state = vi.hoisted(() => ({
  pathname: "/",
  user: null as null | { id: string; email: string },
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: state.push }),
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<object>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("../shared/state/auth", () => ({
  useAuth: () => ({ user: state.user, isLoading: false, logout: vi.fn() }),
}));
vi.mock("../features/notifications/hooks/useNotifications", () => ({
  useNotifications: () => ({ items: [], unreadCount: 0, isLoading: false }),
}));
vi.mock("../features/saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ isSuggestionSaved: () => false }),
}));
vi.mock("../shared/hooks/useSuggestions", () => ({
  useSuggestions: () => ({ suggestions: [], people: [], isFetching: false }),
}));
vi.mock("./HeaderSearch", () => ({ HeaderSearch: () => null }));
vi.mock("./AuthModal", () => ({ AuthModal: () => null }));

beforeEach(() => {
  state.pathname = "/";
  state.user = null;
  state.push.mockReset();
  window.history.replaceState(null, "", "/");
});
afterEach(cleanup);

const mobileNav = () => screen.getByRole("navigation", { name: "Мобільна навігація" });
const desktopNav = () => screen.getByRole("navigation", { name: "Основна навігація" });
const links = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole("link")
    .map((a) => [a.querySelector("span:last-child")?.textContent ?? a.textContent, a.getAttribute("href")]);
const current = (nav: HTMLElement) =>
  Array.from(nav.querySelectorAll("[aria-current]")).map((a) => [
    a.getAttribute("href"),
    a.getAttribute("aria-current"),
  ]);
const openSearch = () => {
  const button = screen.getByRole("button", { name: "Пошук" });
  button.focus();
  fireEvent.click(button);
  return button;
};

describe("Header navigation", () => {
  it.each([
    ["a guest", null],
    ["an account", { id: "v", email: "viewer@example.com" }],
  ])("shows the same five phone sections to %s", (_, user) => {
    state.user = user;
    render(<Header savedCount={0} />);
    expect(links(mobileNav())).toEqual([
      ["Головна", "/"],
      ["Премʼєри", "/calendar"],
      ["Підбір", "/mood"],
      ["Ігри", "/games"],
      ["Список", "/saved"],
    ]);
    expect(mobileNav().closest("header")).toBeNull();
    expect(screen.getByRole("link", { name: "DropDate" })).toHaveAttribute("href", "/");
    if (user) {
      expect(screen.getByRole("button", { name: "Профіль" })).toBeInTheDocument();
    } else {
      expect(screen.getByRole("button", { name: "Увійти" })).toBeInTheDocument();
    }
  });

  it("orders the desktop sections", () => {
    render(<Header savedCount={0} />);
    expect(links(desktopNav()).map(([label]) => label)).toEqual([
      "Премʼєри",
      "Підібрати фільм",
      "Світ кіно",
      "Ігри",
      "Мій список",
    ]);
  });

  it.each([
    ["/", [["/", "page"]]],
    ["/calendar", [["/calendar", "page"]]],
    ["/mood", [["/mood", "page"]]],
    ["/saved", [["/saved", "page"]]],
    ["/games", [["/games", "page"]]],
    ["/games/battle", [["/games", "true"]]],
    ["/gamesx", []],
    ["/search", []],
    ["/profile", []],
    ["/friends", []],
    ["/title/movie/1", []],
    ["/world", []],
  ])("marks only the real section on %s", (pathname, expected) => {
    state.pathname = pathname;
    render(<Header savedCount={0} />);
    expect(current(mobileNav())).toEqual(expected);
  });

  it("marks the world map on desktop", () => {
    state.pathname = "/world";
    render(<Header savedCount={0} />);
    expect(current(desktopNav())).toEqual([["/world", "page"]]);
  });

  it("counts saved titles only when there are some", () => {
    const { rerender } = render(<Header savedCount={0} />);
    expect(mobileNav().querySelector("b")).toBeNull();
    rerender(<Header savedCount={12} />);
    expect(mobileNav().querySelector("b")).toHaveTextContent("12");
  });
});

describe("Header search", () => {
  it("opens over the current page and gives focus back on Escape", () => {
    state.pathname = "/calendar";
    render(<Header savedCount={0} />);
    const button = openSearch();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveFocus();
    expect(state.push).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
    expect(document.body).not.toHaveClass("no-scroll");
  });

  it("keeps Tab inside while it is open", () => {
    render(<Header savedCount={0} />);
    openSearch();
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "дюна" } });
    const buttons = screen.getByRole("dialog").querySelectorAll("button");
    const last = buttons[buttons.length - 1];
    fireEvent.keyDown(field, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(field).toHaveFocus();
  });

  it("sends a query to the results page and ignores a blank one", () => {
    render(<Header savedCount={0} />);
    openSearch();
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.submit(screen.getByRole("dialog"));
    expect(state.push).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: " Дюна " } });
    fireEvent.submit(screen.getByRole("dialog"));
    expect(state.push).toHaveBeenCalledWith(`/search?query=${encodeURIComponent("Дюна")}`);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts with the query being looked at on the results page", () => {
    window.history.replaceState(null, "", "/search?query=tank");
    render(<Header savedCount={0} />);
    openSearch();
    expect(screen.getByRole("textbox")).toHaveValue("tank");
  });

  it("closes when the page changes", () => {
    const { rerender } = render(<Header savedCount={0} />);
    openSearch();
    state.pathname = "/mood";
    rerender(<Header savedCount={0} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
