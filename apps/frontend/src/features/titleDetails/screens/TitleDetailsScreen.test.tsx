import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TitleDetailsIntro } from "../components/TitleDetailsIntro";
import { TitleDetailsScreen } from "./TitleDetailsScreen";
import { CastSlider } from "../components/CastSlider";
import { TitleDetailsHero } from "../components/TitleDetailsHero";
import { TitleDetailsInfoPanels } from "../components/TitleDetailsInfoPanels";
import type { Details } from "../../../shared/lib/release";
import { buildTitleMetaRows } from "../utils/titleMeta";

vi.mock("../components/TrackingStatus", () => ({ TrackingStatus: () => null }));
vi.mock("../components/EpisodeTracker", () => ({ EpisodeTracker: () => null }));
vi.mock("../components/RecommendToFriend", () => ({ RecommendToFriend: () => null }));
vi.mock("../components/AddToSharedList", () => ({ AddToSharedList: () => null }));
vi.mock("../../../shared/ui/SavedListStatusBar", () => ({
  SavedListStatusBar: () => <div role="group" aria-label="Списки" />,
}));

const recommendations = [
  { id: 8, mediaType: "movie", title: "Маяк".repeat(60) },
  { id: 8, mediaType: "tv", title: "Маяк" },
];
const state = vi.hoisted(() => ({
  isLoading: true,
  showRecommendations: false,
  details: null as Details | null,
  statusListType: null as string | null,
  signedIn: false,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: state.signedIn ? { id: 1 } : null }),
}));
vi.mock("../hooks/useTitleDetails", () => ({
  useTitleDetails: () => ({
    details: state.details,
    currentListTypes: state.statusListType ? [state.statusListType] : [],
    currentRelease: null,
    statusListType: state.statusListType,
    localRating: undefined,
    localWatchCount: 1,
    isLoading: state.isLoading,
    error: state.isLoading ? null : state.details ? null : "Не вдалося завантажити деталі.",
    toasts: [],
    recommendations: state.showRecommendations ? recommendations : [],
    suggestions: [],
    metaRows: state.details ? buildTitleMetaRows(state.details) : [],
    getListTypes: () => [],
    formatDate: (value?: string) => value || "—",
    yearFromDate: (value?: string) => (value ? value.slice(0, 4) : ""),
  }),
}));
vi.mock("../../../widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const intro = (
  <TitleDetailsIntro details={{ id: 7, mediaType: "movie", title: "Маяк" }} />
);
const skeleton = () => document.querySelector(".details-hero--skeleton");

describe("TitleDetailsScreen before its data", () => {
  afterEach(() => {
    state.isLoading = true;
    state.showRecommendations = false;
    state.details = null;
    state.statusListType = null;
    state.signedIn = false;
  });

  it("shows the server words instead of the skeleton", () => {
    render(<TitleDetailsScreen initialContent={intro} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Маяк");
    expect(skeleton()).toBeNull();
    // No date, overview or year: no empty lines and no label without a value.
    expect(document.querySelector(".details-facts, .details-overview, .details-kicker")).toBeNull();
  });

  it("links both media types independently of preview controls", () => {
    state.showRecommendations = true;
    render(<TitleDetailsScreen />);
    for (const item of recommendations) {
      const link = screen.getByRole("link", { name: item.title });
      expect(link).toHaveAttribute("href", `/title/${item.mediaType}/8`);
      expect(link.tabIndex).toBe(0);
      expect(link.querySelector("button")).toBeNull();
      const info = screen.getByRole("button", { name: `Опис: ${item.title}` });
      expect(info.closest("a")).toBeNull();
      expect(link.closest('[role="button"]')).toBeNull();
    }
  });

  it("keeps the skeleton without them", () => {
    render(<TitleDetailsScreen />);
    expect(skeleton()).not.toBeNull();
  });

  it("drops them once loading has ended", () => {
    state.isLoading = false;
    render(<TitleDetailsScreen initialContent={intro} />);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });
});

it("keeps the role of a person who both acts and directs", () => {
  const person = { tmdbId: 19, name: "Олена Коваль" };
  render(
    <>
      <TitleDetailsHero
        details={{ id: 7, mediaType: "movie", title: "Маяк", directors: [person] }}
        currentListTypes={[]}
        currentRelease={null}
        releaseStatus={null}
        onBack={vi.fn()}
        onListChange={vi.fn()}
        formatDate={() => ""}
        yearFromDate={() => ""}
      />
      <CastSlider cast={[{ ...person, character: "Анна" }]} />
    </>,
  );
  const links = screen.getAllByRole("link", { name: /Олена Коваль/ });
  expect(links).toHaveLength(2);
  expect(links[0]).toHaveAttribute("href", "/person/19?role=director");
  expect(links[1]).toHaveAttribute("href", "/person/19?role=actor");
  expect(document.querySelector("a button, button a")).toBeNull();
});

describe("TitleDetailsScreen loaded movie layout and copy", () => {
  afterEach(() => {
    state.isLoading = true;
    state.showRecommendations = false;
    state.details = null;
    state.statusListType = null;
  });

  it("renders a single list bar, localized info without technical rows, and mobile-order groups", () => {
    state.isLoading = false;
    state.details = {
      id: 693134,
      mediaType: "movie",
      title: "Дюна: Частина друга",
      overview: "Пол Атрід обʼєднується з фременами.",
      status: "Released",
      originCountry: ["US"],
      releaseDate: "2024-02-27",
      runtime: 166,
      voteAverage: 8.2,
      voteCount: 5400,
      popularity: 170.6,
      directors: [{ tmdbId: 137427, name: "Дені Вільнев" }],
      cast: [{ tmdbId: 1190668, name: "Тімоті Шаламе", character: "Пол Атрід" }],
    };

    render(<TitleDetailsScreen />);

    expect(screen.getAllByRole("group", { name: "Списки" })).toHaveLength(1);
    expect(screen.queryByRole("heading", { name: "Додай до списку" })).toBeNull();

    const infoCard = document.querySelector(".details-info-card");
    expect(infoCard).not.toBeNull();
    expect(within(infoCard as HTMLElement).getByText("Вийшов")).toBeInTheDocument();
    expect(within(infoCard as HTMLElement).getByText("США")).toBeInTheDocument();
    expect(screen.queryByText("Released")).toBeNull();
    expect(screen.queryByText("Популярність")).toBeNull();
    expect(screen.queryByText("Сезони / епізоди")).toBeNull();

    const heading = document.querySelector(".details-heading");
    const actions = document.querySelector(".details-primary-actions");
    const watch = document.querySelector(".details-order-watch");
    const story = document.querySelector(".details-story");
    const cast = document.querySelector(".details-order-cast");
    expect(heading?.querySelector("h1")).toHaveTextContent("Дюна: Частина друга");
    expect(actions?.querySelector('[aria-label="Списки"]')).not.toBeNull();
    expect(watch?.querySelector(".watch-providers")).not.toBeNull();
    expect(story?.querySelector(".details-overview")).toHaveTextContent("Пол Атрід обʼєднується з фременами.");
    expect(cast?.querySelector(".details-cast")).not.toBeNull();
  });

  it("shows personal progress when saved to a status list without duplicating list buttons", () => {
    state.isLoading = false;
    state.signedIn = true;
    state.statusListType = "watched";
    state.details = {
      id: 693134,
      mediaType: "movie",
      title: "Дюна: Частина друга",
      status: "Released",
      originCountry: ["US"],
    };

    render(<TitleDetailsScreen />);

    expect(screen.getAllByRole("group", { name: "Списки" })).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Мій прогрес" })).toBeInTheDocument();
  });

  it("marks only the loaded hero for mobile reordering, not the intro or skeleton", () => {
    const { unmount } = render(<TitleDetailsScreen initialContent={intro} />);
    expect(document.querySelector(".details-hero--loaded")).toBeNull();
    unmount();

    const { unmount: unmountSkeleton } = render(<TitleDetailsScreen />);
    expect(document.querySelector(".details-hero--skeleton")).not.toBeNull();
    expect(document.querySelector(".details-hero--loaded")).toBeNull();
    unmountSkeleton();

    state.isLoading = false;
    state.details = {
      id: 693134,
      mediaType: "movie",
      title: "Дюна: Частина друга",
    };
    render(<TitleDetailsScreen />);
    expect(document.querySelector(".details-hero--loaded")).not.toBeNull();
  });

  it("hides the release panel and empty rating rows when date, rating and votes are missing", () => {
    state.isLoading = false;
    state.details = {
      id: 123,
      mediaType: "movie",
      title: "Фільм без дати",
    };

    render(<TitleDetailsScreen />);

    expect(document.querySelector(".details-release-panel")).toBeNull();
    expect(screen.queryByText("Реліз")).toBeNull();
    expect(screen.queryByText("Рейтинг TMDB")).toBeNull();
    expect(screen.queryByText("Голосів")).toBeNull();
  });

  it("shows only non-empty rating metrics in the release panel without dashes", () => {
    state.isLoading = false;
    state.details = {
      id: 124,
      mediaType: "movie",
      title: "Фільм з рейтингом без голосів",
      voteAverage: 7.5,
      voteCount: 0,
    };

    render(<TitleDetailsScreen />);

    const panel = document.querySelector(".details-release-panel");
    expect(panel).not.toBeNull();
    expect(within(panel as HTMLElement).getByText("Рейтинг TMDB")).toBeInTheDocument();
    expect(within(panel as HTMLElement).queryByText("Реліз")).toBeNull();
    expect(within(panel as HTMLElement).queryByText("Голосів")).toBeNull();
    expect(panel?.querySelector(".details-rating-row--solo.details-rating-row--single")).not.toBeNull();
  });
});

describe("TitleDetailsInfoPanels", () => {
  it("renders nothing when there are no meta rows and no status list", () => {
    const { container } = render(
      <TitleDetailsInfoPanels
        metaRows={[]}
        statusListType={null}
        canRate
        localWatchCount={0}
        onRatingChange={vi.fn()}
        onWatchCountChange={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("uses single-column mode when only info rows are present", () => {
    const { container } = render(
      <TitleDetailsInfoPanels
        metaRows={[{ label: "Статус", value: "Вийшов" }]}
        statusListType={null}
        canRate
        localWatchCount={0}
        onRatingChange={vi.fn()}
        onWatchCountChange={vi.fn()}
      />,
    );
    expect(container.querySelector(".details-body--single")).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "Додай до списку" })).toBeNull();
  });
});
