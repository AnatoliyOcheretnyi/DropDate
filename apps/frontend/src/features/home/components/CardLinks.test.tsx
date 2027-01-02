import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PosterCard } from "../../../shared/ui/PosterCard";
import { DailyPickCard } from "./DailyPickCard";
import { HomeCalendar } from "./HomeCalendar";
import { HomeHero } from "./HomeHero";
import { UpcomingRail } from "./UpcomingRail";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("../hooks/useSpotlightDetails", () => ({
  useSpotlightDetails: () => ({ data: null }),
  spotlightReleaseAt: () => null,
}));
vi.mock("../../../shared/api/http", () => ({
  requestApi: vi.fn().mockResolvedValue({ ok: false }),
}));
vi.mock("../hooks/useWeekAhead", () => ({
  useWeekAhead: () => ({
    trackedCount: 2,
    nearestRelease: null,
    days: [
      {
        dateKey: "2026-12-27",
        weekdayLabel: "Нд",
        dayLabel: "27 грудня",
        events: [
          { id: "old", title: "Архів", mediaType: "movie" },
          { id: "series", title: "Дім", mediaType: "tv", tmdbId: 3, isSeries: true },
        ],
      },
    ],
  }),
}));

describe("home card links", () => {
  it("keeps explicit selection callbacks working for other poster grids", () => {
    const item = { id: 5, title: "Сон", mediaType: "movie" } as const;
    const select = vi.fn();
    const view = render(
      <PosterCard item={item} listTypes={[]} imageSizes="180px" onSelect={select} />,
    );
    const card = view.container.querySelector(".poster-card")!;
    expect(card).toHaveAttribute("role", "button");
    expect(card.querySelector("a")).toBeNull();
    fireEvent.keyDown(card, { key: "Enter" });
    fireEvent.click(card);
    expect(select).toHaveBeenCalledTimes(2);
    expect(select).toHaveBeenLastCalledWith(item);
  });

  it("links the hero title and keeps the reminder separate", () => {
    const item = { id: 12, title: "Сон", mediaType: "movie" } as const;
    const change = vi.fn();
    const hero = (saved: boolean) => (
      <HomeHero
        spotlight={item}
        getListTypes={() => (saved ? ["watchlist", "follow"] : ["watchlist"])}
        onChangeLists={change}
      />
    );
    const view = render(hero(false));
    const title = screen.getByRole("link", { name: item.title });
    expect(title).toHaveAttribute("href", "/title/movie/12");
    expect(title.closest("h2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Детальніше/ })).toHaveAttribute(
      "href",
      "/title/movie/12",
    );
    const save = screen.getByRole("button", { name: /Нагадати/ });
    expect(save.closest("a")).toBeNull();
    fireEvent.click(save);
    expect(change).toHaveBeenCalledWith(item, ["watchlist", "follow"]);
    expect(push).not.toHaveBeenCalled();
    view.rerender(hero(true));
    const active = screen.getByRole("button", { name: "Збережено" });
    expect(active).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(active);
    expect(change).toHaveBeenLastCalledWith(item, ["watchlist"]);
    expect(push).not.toHaveBeenCalled();
  });

  it("reports a refused guest save and leaves the reminder off", () => {
    const item = { id: 12, title: "Сон", mediaType: "movie" } as const;
    const change = vi.fn(() => "full");
    const hero = (id: number, ready: boolean) => (
      <HomeHero
        spotlight={{ ...item, id }}
        savedLoaded={ready}
        getListTypes={() => []}
        onChangeLists={change}
      />
    );
    const view = render(hero(0, true));
    const button = () => screen.getByRole("button", { name: "Нагадати" });
    expect(button()).toBeDisabled();
    view.rerender(hero(12, false));
    expect(button()).toBeDisabled();
    view.rerender(hero(12, true));
    fireEvent.click(button());
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("alert")).toHaveTextContent(/заповнено/);
  });

  it("keeps calendar entries without an ID readable without a broken link", () => {
    render(<HomeCalendar isSignedIn />);
    expect(screen.getByText("Архів").closest("a")).toBeNull();
    expect(screen.getByRole("link", { name: "Дім" })).toHaveAttribute("href", "/title/tv/3");
  });

  it("keeps the daily title private until revealed and its actions independent", () => {
    const props = {
      pick: {
        date: "2026-12-27",
        tmdbId: 31,
        mediaType: "movie",
        title: "Сон",
        reason: {},
      },
      saved: false,
      action: "none",
      onReveal: vi.fn(),
      onToggleSave: vi.fn(),
      onDislike: vi.fn(),
    } as const;
    const view = render(<DailyPickCard {...props} revealed={false} />);
    expect(view.container.querySelector("a[href^='/title/']")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Відкрити/ }));
    expect(props.onReveal).toHaveBeenCalledOnce();
    view.rerender(<DailyPickCard {...props} revealed />);
    expect(screen.getByRole("link", { name: "Сон" })).toHaveAttribute("href", "/title/movie/31");
    const save = screen.getByRole("button", { name: "Зберегти" });
    expect(save.closest("a")).toBeNull();
    fireEvent.click(save);
    expect(props.onToggleSave).toHaveBeenCalledWith(expect.objectContaining({ id: 31 }));
    fireEvent.click(screen.getByRole("button", { name: "Не цікавить" }));
    expect(props.onDislike).toHaveBeenCalledOnce();
  });

  it("keeps the preview and repeated list changes outside the poster link", async () => {
    const item = { id: 7, mediaType: "tv", title: "Дім" } as const;
    const onChangeLists = vi.fn();
    const rail = (following: boolean) => (
      <UpcomingRail
        items={[item]}
        isLoading={false}
        getListTypes={() => following ? ["follow"] : []}
        onChangeLists={onChangeLists}
      />
    );
    const view = render(rail(false));
    const link = screen.getByRole("link", { name: item.title });
    expect(link).toHaveAttribute("href", "/title/tv/7");
    const open = vi.fn();
    link.addEventListener("click", open);
    expect(link.closest("article")?.querySelector("a button")).toBeNull();
    const info = screen.getByRole("button", { name: /^Опис/ });
    expect(info.closest("a")).toBeNull();
    fireEvent.click(info);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(info, { key: "Escape" });
    const follow = screen.getByRole("button", { name: /^Нагадати/ });
    expect(follow.closest("a")).toBeNull();
    fireEvent.click(follow);
    expect(onChangeLists).toHaveBeenCalledWith(item, ["follow"]);
    view.rerender(rail(true));
    fireEvent.click(screen.getByRole("button", { name: /^Дім:/ }));
    expect(onChangeLists).toHaveBeenLastCalledWith(item, []);
    expect(open).not.toHaveBeenCalled();
  });
});
