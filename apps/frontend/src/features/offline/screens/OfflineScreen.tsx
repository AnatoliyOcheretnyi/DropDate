"use client";

import { useEffect, useRef, useState } from "react";
import ColdStartGame from "../../../widgets/coldstart-game/ColdStartGame";
import { backendFetch } from "../../../shared/api/backendFetch";
import { track } from "../../../shared/lib/analytics";
import {
  OFFLINE_LIST_EVENT,
  offlinePosterUrl,
  readOfflineList,
  type OfflineItem,
} from "../../../shared/lib/offlineList";
import { useWakeStore } from "../../../shared/state/backendWake";
import { formatSavedDate } from "../../saved/utils/savedPresentation";

const CHECK_MS = 10_000;
const CHECK_TIMEOUT_MS = 30_000;

/** Whether the site can be reached: navigator.onLine is true with no network too. */
function useNetworkBack() {
  const [back, setBack] = useState(false);

  useEffect(() => {
    let turn = 0;
    let busy = false;
    const check = async () => {
      if (busy || document.hidden) return;
      busy = true;
      const mine = turn;
      const controller = new AbortController();
      const timer = window.setTimeout(
        () => controller.abort(),
        CHECK_TIMEOUT_MS,
      );
      try {
        // Any answer, a sleeping server's 502 too, means the network is there.
        await backendFetch("/api/health", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (mine === turn) setBack(true);
      } catch {
        if (mine === turn) setBack(false);
      } finally {
        window.clearTimeout(timer);
        busy = false;
      }
    };
    const lost = () => {
      turn += 1;
      setBack(false);
    };
    void check();
    const clock = window.setInterval(check, CHECK_MS);
    window.addEventListener("online", check);
    window.addEventListener("offline", lost);
    document.addEventListener("visibilitychange", check);
    return () => {
      turn += 1;
      window.clearInterval(clock);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", lost);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  return back;
}

/** null until the browser's storage has been read. */
function useOfflineItems() {
  const [items, setItems] = useState<OfflineItem[] | null>(null);

  useEffect(() => {
    const read = () => setItems(readOfflineList());
    read();
    window.addEventListener(OFFLINE_LIST_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(OFFLINE_LIST_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);

  return items;
}

function Poster({ url }: { url?: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return <span className="offline-item__poster" aria-hidden="true" />;
  }
  return (
    // Plain <img>: this is the exact address the service worker keeps.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="offline-item__poster"
      src={offlinePosterUrl(url)}
      alt=""
      onError={() => setFailed(true)}
    />
  );
}

// The page is shown under the address that did not open, so loading it again
// opens that address. Opened by itself, it leads home.
function goBack() {
  if (window.location.pathname === "/offline") window.location.assign("/");
  else window.location.reload();
}

// The game was made for a wait it could hold open; here nothing closes by itself.
const hold = () => {};

export function OfflineScreen() {
  const back = useNetworkBack();
  const items = useOfflineItems();
  const [playing, setPlaying] = useState(false);
  const [speech, setSpeech] = useState("");
  const playButton = useRef<HTMLButtonElement>(null);
  const counted = useRef(false);

  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    // Without a network it is kept and sent later, see analytics.ts.
    track("offline_opened");
  }, []);

  // The wake overlay would cover the list and the game.
  useEffect(() => {
    useWakeStore.setState({ quiet: true });
    return () => useWakeStore.setState({ quiet: false });
  }, []);

  function skip() {
    setPlaying(false);
    setSpeech("");
    requestAnimationFrame(() => playButton.current?.focus());
  }

  return (
    <main className="offline-page">
      <div role="status">
        <h1>{back ? "Мережа повернулась" : "Немає мережі"}</h1>
        <p>
          {back
            ? "Можна повертатися на сайт."
            : "Сторінка не відкрилась. Тут те, що є на цьому пристрої."}
        </p>
      </div>
      <button
        type="button"
        className="btn-pill btn-pill--accent"
        onClick={back ? goBack : () => window.location.reload()}
      >
        {back ? "Повернутися" : "Спробувати ще"}
      </button>

      <section className="offline-page__game" aria-labelledby="offline-game">
        <h2 id="offline-game">Котушка</h2>
        {playing ? (
          <ColdStartGame
            hold={hold}
            leave={goBack}
            skip={skip}
            announce={setSpeech}
            // The page itself says that the network is back and holds the button.
            notice=""
            stranded={false}
            progress={null}
          />
        ) : (
          <button
            type="button"
            ref={playButton}
            className="btn-pill btn-pill--ghost"
            onClick={() => setPlaying(true)}
          >
            Зіграти
          </button>
        )}
        <span className="visually-hidden" role="status">
          {speech}
        </span>
      </section>

      <section aria-labelledby="offline-list">
        <h2 id="offline-list">Твій список</h2>
        {items === null ? (
          <p>Читаємо список…</p>
        ) : items.length === 0 ? (
          <p>На цьому пристрої поки немає збереженого списку.</p>
        ) : (
          <ul className="offline-list">
            {items.map((item, index) => {
              const date = formatSavedDate(item.date);
              return (
                <li className="offline-item" key={`${index}-${item.title}`}>
                  <Poster key={item.posterUrl} url={item.posterUrl} />
                  <strong>{item.title}</strong>
                  {date ? <span>{date}</span> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}
