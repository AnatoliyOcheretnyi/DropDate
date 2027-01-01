"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBrowserValue } from "../../../shared/hooks/useBrowserValue";
import { Reveal } from "../../../shared/ui/Reveal";
import { webQueryKeys } from "../../../shared/api/queryKeys";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";
import { useFriends } from "../../friends/hooks/useFriends";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { StatRow } from "../../profile/components/StatRow";
import { GameShell } from "../components/GameShell";
import { GameHubCard } from "../components/GameHubCard";
import { DailyBanner } from "../components/DailyBanner";
import { DuelPanel } from "../components/DuelPanel";
import { GameLeaderboard, type LeaderRow } from "../components/GameLeaderboard";
import { useAllGameStats } from "../hooks/useGameStats";
import { useGamePosters } from "../hooks/useGamePosters";
import { nextGameAt, score, utcDay, type FrameRound } from "../frameRules";
import { readFrameState } from "../store/frameStore";
import type { IconName } from "../../../shared/ui/Icon";

type HubCard = {
  id: string;
  href: string;
  emoji?: string;
  icon?: IconName;
  title: string;
  /** One line of rules. */
  description: string;
  /** Roughly how long one session takes. */
  time: string;
  /** Played against a friend, so both need an account. */
  withFriends?: boolean;
  accentA: string;
  /** Stats key in localStorage; cards without scores (wheel) omit it. */
  statsKey?: string;
  statUnit?: string;
};

const CARDS: HubCard[] = [
  {
    id: "frame",
    href: "/games/frame",
    icon: "clapperboard",
    title: "Кадр дня",
    description: "Впізнай фільм дня за шість спроб",
    time: "≈ 2 хв",
    accentA: "rgba(115, 190, 255, 0.35)",
  },
  {
    id: "people",
    href: "/games/people",
    emoji: "🎭",
    title: "Люди кіно",
    description: "Поєднуй акторів і режисерів з їхніми фільмами",
    time: "≈ 3 хв",
    accentA: "rgba(204, 154, 255, 0.35)",
    statsKey: "people",
    statUnit: "/10",
  },
  {
    id: "akinator",
    href: "/games/akinator",
    emoji: "🔮",
    title: "Кіноакінатор",
    description: "Задумай фільм, а я вгадаю його за 20 питань",
    time: "≈ 3 хв",
    accentA: "rgba(255, 190, 92, 0.38)",
  },
  {
    id: "cinema_time",
    href: "/games/battle?choose=time",
    emoji: "🕰️",
    title: "Кіночас",
    description: "Вгадуй роки й порядок виходу фільмів",
    time: "≈ 3 хв",
    accentA: "rgba(115, 240, 193, 0.35)",
  },
  {
    id: "blitz",
    href: "/games/blitz",
    emoji: "🖼️",
    title: "Вгадай за кадром",
    description: "Впізнай фільм за кадром, з таймером чи без",
    time: "≈ 2 хв",
    accentA: "rgba(240, 115, 162, 0.35)",
    statsKey: "blitz",
    statUnit: "/10",
  },
  {
    id: "wheel",
    href: "/games/wheel",
    emoji: "🎡",
    title: "Колесо вечора",
    description: "Крутни, і колесо обере фільм із «Хочу подивитись»",
    time: "≈ 1 хв",
    accentA: "rgba(160, 115, 240, 0.35)",
  },
  {
    id: "friend_taste",
    href: "/games/friend-taste",
    emoji: "👥",
    title: "Смак друга",
    description: "Вгадай, який фільм друг оцінив вище",
    time: "≈ 3 хв",
    withFriends: true,
    accentA: "rgba(115, 240, 231, 0.35)",
    statsKey: "friend_taste",
    statUnit: "/10",
  },
];

const SECTIONS = [
  { title: "Грай одразу", text: "Акаунт не потрібен.", withFriends: false },
  { title: "З друзями", text: "Потрібні акаунти в тебе й у друга.", withFriends: true },
];

// The daily challenge rotates across seedable games by UTC day, so every
// player lands on the same game with the same backend-seeded questions.
const DAILY_ROTATION = [
  { label: "Кінодуель: дати", href: "/games/battle?mode=release_date&daily=1", statsKey: "battle_release_date" },
  { label: "Вгадай за кадром", href: "/games/blitz?daily=1", statsKey: "blitz" },
  { label: "Кінодуель: рейтинги", href: "/games/battle?mode=rating&daily=1", statsKey: "battle_rating" },
  { label: "Вгадай рік", href: "/games/year?daily=1", statsKey: "year" },
];

const dailyIndexOfToday = () => {
  const now = new Date();
  const utcDay = Math.floor(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) / 86400000
  );
  return utcDay % DAILY_ROTATION.length;
};

const dailyDateLabel = () =>
  new Intl.DateTimeFormat("uk-UA", { day: "numeric", month: "long" }).format(new Date());

const isToday = (value?: string) => {
  if (!value) {
    return false;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return false;
  }
  const now = new Date();
  return (
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate()
  );
};

export function GamesHubScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const stats = useAllGameStats();
  // Storage and the clock are read after mount only.
  const [frame, setFrame] = useState<FrameRound | null>(null);
  useEffect(() => {
    let timer = 0;
    const refresh = () => {
      const today = utcDay(Date.now());
      const { round } = readFrameState();
      setFrame(round?.day === today ? round : null);
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, nextGameAt(today) - Date.now() + 1000);
    };
    refresh();
    // The game may be finished in another tab, or the day may end meanwhile.
    window.addEventListener("storage", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("storage", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  const { accessToken, user, isLoading: authLoading } = useAuth();
  const { friends, isLoading: friendsLoading } = useFriends();
  const { saved } = useSavedReleases();
  const { backdrop, sliceFor } = useGamePosters();
  const [announcement, setAnnouncement] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createFailed, setCreateFailed] = useState(false);

  const isAuthed = Boolean(user && accessToken);

  const progress = useQuery({
    queryKey: ["game-progress-summary", user?.id],
    enabled: isAuthed,
    queryFn: async () => {
      const response = await fetchWithAuth("/api/games/stats", {}, user?.id);
      const payload = (await response.json()) as {
        dailyStreak?: number | null;
        achievements?: string[] | null;
      };
      return {
        dailyStreak: typeof payload.dailyStreak === "number" ? payload.dailyStreak : 0,
        achievements: Array.isArray(payload.achievements) ? payload.achievements : [],
      };
    },
  });

  const leaders = useQuery({
    queryKey: ["game-leaderboard", user?.id],
    enabled: isAuthed,
    queryFn: async () => {
      const response = await fetchWithAuth("/api/games/leaderboard", {}, user?.id);
      const payload = (await response.json()) as {
        items?: LeaderRow[] | null;
      };
      return Array.isArray(payload.items) ? payload.items : [];
    },
  });

  const watchlistCount = saved.filter((item) =>
    (item.listTypes ?? []).includes("watchlist")
  ).length;

  const dailyIndex = useBrowserValue(dailyIndexOfToday);
  const dateLabel = useBrowserValue(dailyDateLabel);
  const daily = dailyIndex === null ? null : DAILY_ROTATION[dailyIndex];
  const dailyStats = daily ? stats[daily.statsKey] : undefined;
  const playedToday = isToday(dailyStats?.lastPlayedAt);

  const totals = useMemo(() => {
    const entries = Object.values(stats);
    return {
      plays: entries.reduce((sum, entry) => sum + entry.plays, 0),
      best: entries.reduce((max, entry) => Math.max(max, entry.bestScore), 0),
    };
  }, [stats]);

  const myPlace = useMemo(() => {
    const index = (leaders.data ?? []).findIndex((row) => row.userId === user?.id);
    return index >= 0 ? `№${index + 1}` : "—";
  }, [leaders.data, user?.id]);

  const handleCreateChallenge = useCallback(
    async (opponentId: string, gameId: string) => {
      if (!accessToken) {
        return;
      }
      setIsCreating(true);
      setAnnouncement("");
      setCreateFailed(false);
      try {
        const response = await fetchWithAuth(
          "/api/games/challenges",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ opponentId, gameId }),
          },
          user?.id,
        );
        const payload = (await response.json()) as { id?: string };
        if (!response.ok || !payload.id) throw new Error("create failed");
        await queryClient.invalidateQueries({
          queryKey: webQueryKeys.gameChallenges(user?.id ?? "guest"),
        });
        setAnnouncement("Виклик створено. Твій хід.");
      } catch {
        setCreateFailed(true);
      } finally {
        setIsCreating(false);
      }
    },
    [accessToken, queryClient, user?.id]
  );

  const statTiles = [
    { key: "streak", value: progress.data?.dailyStreak ?? 0, label: "днів поспіль" },
    { key: "plays", value: totals.plays, label: "ігор зіграно" },
    { key: "best", value: totals.best, label: "найкращий рахунок" },
    {
      key: "achievements",
      value: progress.data?.achievements.length ?? 0,
      label: "ігрових досягнень",
    },
    { key: "place", value: myPlace, label: "місце в рейтингу" },
  ];

  return (
    <GameShell withBack={false}>
      <div className="games-head games-head--tight">
        <p className="eyebrow">Міні-ігри</p>
        <h1>Ігрова зала</h1>
        <p className="games-lead">
          Швидкі кіноігри: вгадуй, порівнюй, розставляй — і додавай знахідки у
          свій список прямо під час гри.
        </p>
      </div>

      <Reveal>
        <DailyBanner
          label={daily?.label}
          dateLabel={dateLabel ?? undefined}
          backdrop={backdrop}
          playedScore={
            playedToday && dailyStats ? `${dailyStats.bestScore}` : undefined
          }
          onPlay={daily ? () => router.push(daily.href) : undefined}
        />
      </Reveal>

      {isAuthed ? (
        <StatRow items={statTiles} isLoading={progress.isLoading} />
      ) : authLoading ? null : (
        <p className="games-guest-strip">
          Увійди, щоб зберігати рекорди, серії днів поспіль і місце в рейтингу.
        </p>
      )}

      {SECTIONS.map((section) => {
        const cards = CARDS.filter((card) => Boolean(card.withFriends) === section.withFriends);
        return (
          <section key={section.title} aria-label={section.title}>
            <div className="games-grid-head">
              <div>
                <h2>{section.title}</h2>
                <p>{section.text}</p>
              </div>
            </div>
            <div className="games-hub-grid">
              {cards.map((card) => {
                const index = CARDS.indexOf(card);
                const stat = card.statsKey ? stats[card.statsKey] : undefined;
                const hasRecord = Boolean(stat && stat.plays > 0);
                const frameDone = card.id === "frame" && frame !== null && frame.status !== "playing";
                const meta =
                  card.withFriends && !user && !authLoading
                    ? "Потрібен акаунт"
                    : card.id === "frame"
                    ? frameDone
                      ? score(frame!)
                      : frame?.guesses.length
                        ? "Не завершено"
                        : "Ще не грав"
                    : card.id === "wheel"
                    ? watchlistCount > 0
                      ? `У колі: ${watchlistCount}`
                      : "Додай у «Хочу»"
                    : card.id === "cinema_time" ? "3 режими"
                    : hasRecord
                      ? `Рекорд ${stat!.bestScore}${card.statUnit ?? ""}`
                      : "Ще не грав";
                return (
                  <Reveal key={card.id} delay={index * 60}>
                    <GameHubCard
                      emoji={card.emoji}
                      icon={card.icon}
                      title={card.title}
                      description={card.description}
                      time={card.time}
                      meta={meta}
                      isRecord={hasRecord || frameDone}
                      accentA={card.accentA}
                      posters={sliceFor(index)}
                      onClick={() => router.push(card.href)}
                    />
                  </Reveal>
                );
              })}
            </div>
          </section>
        );
      })}

      {isAuthed ? (
        <Reveal>
          <DuelPanel
            friends={friends}
            friendsLoading={friendsLoading}
            isCreating={isCreating}
            announcement={announcement}
            createFailed={createFailed}
            onCreate={(opponentId, gameId) => void handleCreateChallenge(opponentId, gameId)}
            onOpen={(href) => router.push(href)}
          />
        </Reveal>
      ) : null}

      {isAuthed ? (
        <GameLeaderboard
          rows={leaders.data ?? []}
          currentUserId={user?.id}
          isLoading={leaders.isLoading}
        />
      ) : null}
    </GameShell>
  );
}
