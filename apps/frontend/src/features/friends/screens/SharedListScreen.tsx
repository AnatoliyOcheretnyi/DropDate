"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";
import { CoverImage } from "../../../shared/ui/CoverImage";
import { AppPageShell } from "../../../widgets/AppPageShell";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { useSharedLists } from "../hooks/useSharedLists";

type ListItem = {
  ID: string;
  TMDBID: number;
  MediaType: string;
  Title: string;
  PosterURL?: string | null;
};

class AccessDenied extends Error {}

export function SharedListScreen({ listId }: { listId: string }) {
  const router = useRouter();
  const { savedCount } = useSavedReleases();
  const { user, accessToken, isLoading: authLoading } = useAuth();
  const lists = useSharedLists();
  const items = useQuery({
    queryKey: ["shared-list-items", user?.id, listId],
    enabled: Boolean(user && accessToken),
    retry: false,
    networkMode: "always",
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth(
        `/api/social/lists/items?listId=${encodeURIComponent(listId)}`,
        { signal, cache: "no-store" },
        user?.id,
      );
      if (response.status === 403) throw new AccessDenied();
      if (!response.ok) throw new Error("Не вдалося завантажити список.");
      const { items } = await response.json();
      if (items === null) return [];
      if (!Array.isArray(items)) throw new Error("Invalid list response");
      return items as ListItem[];
    },
  });

  function content() {
    if (authLoading) return <p>Завантажуємо…</p>;
    if (!user) return <p>Увійди, щоб побачити список.</p>;
    if (items.isPending || (items.isError && items.isFetching)) return <p>Завантажуємо…</p>;
    if (items.error instanceof AccessDenied)
      return <p>У тебе немає доступу до цього списку.</p>;
    if (items.isError)
      return (
        <div role="alert">
          <p>Не вдалося завантажити список.</p>
          <button className="friends-empty__reset" onClick={() => void items.refetch()}>
            Спробувати ще раз
          </button>
        </div>
      );
    if (!items.data.length)
      return <p>У списку ще нічого немає. Додай фільм чи серіал зі сторінки тайтла.</p>;

    return (
      <div className="shared-titles">
        {items.data.map((item) => (
          <Link key={item.ID} href={`/title/${item.MediaType}/${item.TMDBID}`}>
            <div className="shared-titles__poster">
              {item.PosterURL ? (
                <CoverImage src={item.PosterURL} alt="" sizes="180px" />
              ) : (
                <span aria-hidden="true">🎬</span>
              )}
            </div>
            <strong>{item.Title}</strong>
          </Link>
        ))}
      </div>
    );
  }

  return (
    <main className="page page--friends">
      <AppPageShell
        active="home"
        savedCount={savedCount}
        onChange={(view) => router.push(view === "saved" ? "/saved" : "/")}
        isSearchOpen={false}
        onSearchToggle={() => router.push("/search")}
        onSearchClose={() => undefined}
      >
        <div className="friends-backdrop" aria-hidden="true" />
        <section className="friends-shell shared-list">
          <Link href="/friends/activity?tab=lists" className="friend-activity__back">
            ← Назад
          </Link>
          <h1>{lists.data?.find((list) => list.ID === listId)?.Name || "Спільний список"}</h1>
          {content()}
        </section>
      </AppPageShell>
    </main>
  );
}
