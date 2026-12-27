"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type GameComponent from "./coldstart-game/ColdStartGame";
import { loadColdStartFilms } from "../shared/lib/coldStartFilms";
import { useBackendWake } from "../shared/hooks/useBackendWake";

const FILM_INTERVAL_MS = 2600;
// Render's free tier typically wakes in well under a minute.
const EXPECTED_WAKE_MS = 45000;
const BLOCKED_EVENTS = [
  "keydown",
  "keyup",
  "beforeinput",
  "mousedown",
  "pointerdown",
  "touchstart",
  "click",
];
const BLOCKED_KEYS = new Set([
  "Escape",
  "Tab",
  "Enter",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

export function ColdStartOverlay() {
  // A take outlives the coordinator's 900 ms ready state. Never key the
  // portal or the game by backend status, including at the three-minute limit.
  const [held, setHeld] = useState(false);
  const hold = useCallback((round: boolean)=>setHeld(round),[]);
  const [playing,play] = useState(false);
  const [Game,load] = useState<typeof GameComponent>();
  const { status, waitedMs, isOpen, awake, offline, failed, stranded, release } = useBackendWake(held);
  const [speech,say] = useState("");
  const heard = useRef({ notice: "", offline: false });
  const portal = useMemo(
    () => (isOpen ? document.createElement("div") : null),
    [isOpen],
  );
  const dialog = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const game = playing && (held || !awake);
  const notice = awake ? "З’єднання відновлено, можна користуватися сервісом далі." :
    failed ? "Сервер поки не відповідає. Спробуй ще раз трохи згодом." : "";
  const network = "Немає мережі. Гра працює, а сайт відкриємо, щойно зʼявиться звʼязок.";

  function leave() {
    setHeld(false);
    play(false);
    release();
  }
  function skip() {
    play(false);
    setHeld(false);
    requestAnimationFrame(()=>playButton.current?.focus());
  }

  useEffect(()=>{
    if (status !== "waking" || Game) return;
    void import("./coldstart-game/ColdStartGame")
      .then((module) => load(() => module.default))
      .catch(() => {
        // Film rotation and the health check work without the optional chunk.
      });
  },[status,Game]);

  // Speak only what changed: a dropped network must not repeat the notice.
  useEffect(()=>{
    const before = heard.current;
    heard.current = isOpen ? { notice, offline } : { notice: "", offline: false };
    if (!isOpen) {
      play(false);
      say("");
    } else if (notice) {
      if (notice !== before.notice) say(held ? notice+" Кнопка «Перейти на сайт»." : "Сайт готовий.");
    } else if (offline !== before.offline) say(offline ? network : "");
    else if (before.notice) say("");
  },[isOpen,notice,offline,held]);

  // Read localStorage only once the overlay is actually needed, and only on the
  // client, so the server and first client render agree.
  const films = useMemo(() => (isOpen ? loadColdStartFilms() : []), [isOpen]);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!isOpen || game || films.length < 2) return;
    const id = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % films.length);
    }, FILM_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [isOpen, game, films.length]);

  // The page behind is unusable until the backend answers, but it must stay as
  // it is: swallow input before any dialog sees it, and lock the scroll on
  // <html>, since dialogs save and restore body.style.overflow themselves.
  useEffect(() => {
    if (!portal) return;
    const previous = document.activeElement;
    document.body.append(portal);
    let last: HTMLElement = dialog.current!;
    const focus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && portal.contains(event.target)) last = event.target;
      else (last.isConnected ? last : dialog.current)?.focus({preventScroll:true});
    };
    // React delegates the portal's handlers to this node. Stop bubbling only
    // after those handlers run, before document listeners close another modal.
    const stop = (event: Event) => event.stopPropagation();
    const block = (event: Event) => {
      if (event.target instanceof Node && portal.contains(event.target)) return;
      event.stopImmediatePropagation();
      if (event instanceof KeyboardEvent) {
        const shortcut = event.ctrlKey || event.metaKey;
        const blocked = shortcut
          ? ["v", "x"].includes(event.key.toLowerCase())
          : event.key.length === 1 || BLOCKED_KEYS.has(event.key);
        if (blocked) event.preventDefault();
      } else if (["beforeinput", "mousedown", "click"].includes(event.type)) {
        event.preventDefault();
      }
    };
    BLOCKED_EVENTS.forEach((type) => window.addEventListener(type, block, true));
    BLOCKED_EVENTS.forEach(type=>portal.addEventListener(type,stop));
    document.addEventListener("focusin",focus);
    last.focus({preventScroll:true});
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      BLOCKED_EVENTS.forEach((type) =>
        window.removeEventListener(type, block, true),
      );
      BLOCKED_EVENTS.forEach(type=>portal.removeEventListener(type,stop));
      document.removeEventListener("focusin",focus);
      portal.remove();
      document.documentElement.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
      if (document.activeElement === document.body) {
        const main = document.querySelector("main");
        if (main && !main.hasAttribute("tabindex")) main.tabIndex = -1;
        main?.focus({preventScroll:true});
      }
    };
  }, [portal]);

  useEffect(()=>{
    if (portal && !portal.contains(document.activeElement))
      (portal.querySelector("button") ?? dialog.current)?.focus();
  },[portal,notice,game,stranded]);

  if (!portal) return null;

  const film = films[index] ?? films[0];
  const seconds = Math.floor(waitedMs / 1000);
  const progress =
    status === "ready" ? 100 : Math.min(92, (waitedMs / EXPECTED_WAKE_MS) * 92);

  const progressView = <>
    {!offline && <div className="coldstart__progress" aria-hidden="true">
      <span className="coldstart__progress-bar" style={{width: `${progress}%`}} />
    </div>}
    {!awake && <p className="coldstart__timer">{offline ? network : seconds < 1 ? "Стукаємо в двері…" :
      waitedMs > 60_000 ? `Довше, ніж зазвичай, але ми стукаємо далі. ${seconds} с` : `Чекаємо ${seconds} с`}</p>}
  </>;
  return <>{createPortal(
    <div className="coldstart" data-offline={offline} ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="wake-title"
      onKeyDown={e=>{
        if (e.repeat && ["Enter", " ", "ArrowUp"].includes(e.key)) {
          e.preventDefault();
          return;
        }
        if (e.key === "Escape") {
          if(notice) leave();
          else if(game) skip();
        }
        if (e.key === "Tab") {
          e.preventDefault();
          const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
          const index = buttons.findIndex(b=>b===document.activeElement);
          const length = buttons.length;
          const next = index < 0 && e.shiftKey ? length - 1 : index + (e.shiftKey ? -1 : 1);
          buttons[(next + length) % length]?.focus();
        }
      }}>
      <div className="coldstart__panel">
        <p className="coldstart__eyebrow">{awake ? "Сервер прокинувся" : "Сервер прокидається"}</p>
        <h2 className="coldstart__title" id="wake-title">{game ? "Котушка" : awake ? "Готово — вмикаємось" : "Зачекай хвилинку"}</h2>
        {game && Game ? <Game hold={hold} leave={leave} skip={skip} announce={say} notice={notice} stranded={stranded} progress={progressView}/> : <>
          {!awake && <p className="coldstart__hint">
            DropDate живе на безкоштовному хостингу, тож після простою сервер стартує заново. А поки — щось із золотої десятки.
          </p>}
          {!awake && film ? (
            <div className="coldstart__film" key={`${film.mediaType}-${film.id}`}>
              {film.posterUrl ? (
                // Plain <img>: next/image would route through the Next server,
                // which is the thing we are already waiting on.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  className="coldstart__poster"
                  src={film.posterUrl}
                  alt={film.title}
                />
              ) : null}
              <div className="coldstart__film-body">
                <strong className="coldstart__film-title">{film.title}</strong>
                {film.year ? (
                  <span className="coldstart__film-year">{film.year}</span>
                ) : null}
              </div>
            </div>
          ) : null}

          {progressView}
          {Game && !awake && <button ref={playButton} className="btn-pill btn-pill--accent" onClick={()=>play(true)}>Зіграти, поки чекаємо</button>}
          </>}
        <span className="coldstart__sr" role="status">{speech}</span>
      </div>
    </div>,portal
  )}</>;
}
