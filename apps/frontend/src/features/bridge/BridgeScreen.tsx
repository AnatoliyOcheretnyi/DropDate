"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Header } from "../../widgets/Header";
import { GuestState } from "../../widgets/GuestState";
import { PickCard } from "../../shared/ui/PickCard";
import { fetchWithAuth, useAuth } from "../../shared/state/auth";
import { useSavedReleases } from "../saved/hooks/useSavedReleases";

type BridgeItem = {
  tmdbId: number; mediaType: "movie" | "tv"; title: string; year?: string;
  posterUrl?: string; rating?: number; country: string; countryCode: string; reason: string;
};

export function BridgeScreen() {
  const router = useRouter();
  const { user, accessToken, isLoading: authLoading } = useAuth();
  const { saved, getListTypes, toggleListType, isSavedLoaded } = useSavedReleases();
  // A session being restored is not a guest.
  const guest = !user && !authLoading;
  const [adventure, setAdventure] = useState(2);
  const [mediaType, setMediaType] = useState<"movie" | "tv">("movie");
  const [runtimeLTE, setRuntimeLTE] = useState(0);

  const query = useQuery({
    queryKey: ["bridge", user?.id, adventure, mediaType, runtimeLTE],
    enabled: Boolean(user && accessToken),
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ adventure: String(adventure), mediaType });
      if (runtimeLTE) params.set("runtimeLTE", String(runtimeLTE));
      const response = await fetchWithAuth(`/api/bridge?${params}`, { signal }, user?.id);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || "Не вдалося побудувати міст");
      return payload.items as BridgeItem[];
    },
  });

  return (
    <main className="page page--bridge">
      <Header savedCount={saved.length} />
      <section className="bridge-shell">
        <div className="bridge-hero">
          <p className="eyebrow">Культурний міст</p>
          <h1>Від знайомого смаку<br />до нового кіно.</h1>
          {guest ? null : <p>П’ять фільмів чи серіалів із різних кінокультур, з яких легко почати. Не випадковість, а зрозумілий зв’язок із тим, що тобі вже подобається.</p>}
        </div>

        {user ? <div className="bridge-controls">
          <label>Рівень пригоди <strong>{adventure}/3</strong><input type="range" min="1" max="3" value={adventure} onChange={(event) => setAdventure(Number(event.target.value))} /></label>
          <div><button className={mediaType === "movie" ? "is-active" : ""} onClick={() => setMediaType("movie")}>Фільми</button><button className={mediaType === "tv" ? "is-active" : ""} onClick={() => setMediaType("tv")}>Серіали</button></div>
          <select value={runtimeLTE} onChange={(event) => setRuntimeLTE(Number(event.target.value))} disabled={mediaType === "tv"}>
            <option value="0">Будь-яка тривалість</option><option value="100">До 100 хв</option><option value="130">До 130 хв</option>
          </select>
        </div> : null}

        {guest ? (
          <GuestState
            headingLevel={2}
            title="Як це працює"
            text="Сподобалися «Ножі наголо» — міст веде в Південну Корею, до «Паразитів»: тут теж заможний дім, де кожен щось приховує. З акаунтом міст будується з того, що подобається саме тобі."
            lead={{ href: "/title/movie/496243", label: "Відкрити «Паразитів»" }}
          />
        ) : null}
        {!user && authLoading ? <div className="bridge-empty" role="status">Завантажуємо…</div> : null}
        {query.isLoading ? <div className="bridge-empty">Шукаємо зв’язки між кінокультурами…</div> : null}
        {query.error ? <div className="bridge-empty">{query.error.message}</div> : null}
        <div className="mood-grid bridge-grid">
          {(query.data ?? []).map((item) => {
            const suggestion = { id: item.tmdbId, mediaType: item.mediaType, title: item.title, year: item.year, posterUrl: item.posterUrl };
            const savedItem = getListTypes(suggestion).includes("watchlist");
            return <PickCard key={`${item.mediaType}-${item.tmdbId}`} item={item} onDetails={() => router.push(`/title/${item.mediaType}/${item.tmdbId}`)} meta={<><span>{item.country}</span><span className="bridge-reason">{item.reason}</span></>} secondaryAction={<button className={`mood-card-action${savedItem ? " saved" : ""}`} disabled={!isSavedLoaded} data-saved-wait={!isSavedLoaded || undefined} onClick={() => toggleListType(suggestion, "watchlist", { title: item.title, type: item.mediaType === "movie" ? "movie" : "series", nextRelease: "", source: "tmdb", posterUrl: item.posterUrl, status: "released" })}>{savedItem ? "Збережено ✓" : "+ Зберегти"}</button>} />;
          })}
        </div>
      </section>
    </main>
  );
}
