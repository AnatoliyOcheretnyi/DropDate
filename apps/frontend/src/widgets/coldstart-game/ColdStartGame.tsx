import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { advance, jump, newRun, sizes, type Run, type Item } from "./engine";
import { move, sequence, type Frame } from "./calm";

const key = "dropdate:coldstart-game:best:v1";
function records() {
  try {
    const best = JSON.parse(localStorage.getItem(key) ?? "null");
    if (best && ["run", "calm"].every(k => Number.isSafeInteger(best[k]) && best[k] >= 0)) {
      return best as { run: number; calm: number };
    }
  } catch { /* Private storage. */ }
  return { run: 0, calm: 0 };
}

function draw(canvas: HTMLCanvasElement, run: Run, frames?: Frame[]) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const c = context;
  const styles = getComputedStyle(canvas);
  const color = (name: string) => styles.getPropertyValue("--" + name).trim();
  function box(x: number, y: number, w: number, h: number, fill: string) {
    c.fillStyle = fill;
    c.fillRect(x, y, w, h);
  }
  function disc(x: number, y: number, r: number, fill: string) {
    c.beginPath();
    c.arc(x, y, r, 0, 2*Math.PI);
    c.fillStyle = fill;
    c.fill();
  }
  const dark = "#0d1722";
  function figure(kind: Item, x: number) {
    const [w, h] = sizes[kind];
    if (kind === "ticket") {
      // 46 above the centre of the reel on the ground, as in the hit test.
      const y = frames ? 85 : 42;
      box(x-8, y-5, w, h, color("warning"));
      disc(x-8, y, 2, dark);
      disc(x+8, y, 2, dark);
    } else if (kind === "reels") {
      for (const y of [73, 92]) {
        disc(x, y, 9.5, "#8fa3c2");
        disc(x, y, 4, dark);
      }
    } else if (kind === "popcorn") {
      box(x-10, 80, w, 21, color("error"));
      for (const dx of [-6, 0, 6]) {
        disc(x+dx, dx ? 80 : 76, 4, color("text"));
        box(x+dx, 84, 2, 16, color("text"));
      }
    } else {
      box(x-12, 101-h, w, h, "#c9d3e3");
      box(x-12, 81, w, 3, dark);
      for (const dx of [-9, 0, 9]) box(x+dx, 75, 4, 6, dark);
    }
  }
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.clearRect(0, 0, 320, 140);
  box(0, 101, 320, 18, "#64789a");
  for (let i = -run.distance % 14; i < 320; i+=14) box(i, 106, 8, 8, dark);
  if (frames) {
    frames.forEach((frame, i) => {
      c.strokeStyle = "#64789a";
      c.strokeRect(i*64+2, 30, 60, 70);
      if (frame !== "порожньо") figure(frame === "квиток" ? "ticket" : "clapper", 32+i*64);
    });
  } else {
    run.items.forEach(item => figure(item.kind, item.x));
  }
  c.translate(frames ? 32 : 40, 88-run.height);
  c.rotate(run.distance/13);
  disc(0, 0, 13, color("accent"));
  for (let i=0;i<5;i++) {
    disc(7, 0, 3, dark);
    c.rotate(Math.PI*2/5);
  }
}

type Props = {
  hold: (round: boolean) => void;
  leave: () => void;
  skip: () => void;
  announce: (message: string) => void;
  notice: string;
  stranded: boolean;
  progress: ReactNode;
};

export default function ColdStartGame({hold, leave, skip, announce, notice, stranded, progress}: Props) {
  const [calm, setCalm] = useState(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
  const [frames, setFrames] = useState(() => sequence());
  const [position, setPosition] = useState(0);
  const [message, setMessage] = useState("");
  const [take, setTake] = useState(0);
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(records);
  const [result, setResult] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const run = useRef(newRun());
  const locked = useRef(0);
  const pointed = useRef(false);
  // The mode was switched after the wait had ended offline: only the game
  // keeps the dialog open then, so the untouched strip must hold it too.
  const [kept, keep] = useState(false);
  const done = position === 20;
  const record = calm ? best.calm : best.run;
  function upcoming(n: number) {
    return `Далі: ${frames[n] ?? "фініш"}, потім ${frames[n+1] ?? "фініш"}.`;
  }

  const save = useCallback((mode: "run" | "calm", value: number) => {
    if (value <= best[mode]) return "";
    const stored = records();
    const updated = {
      run: Math.max(stored.run, best.run),
      calm: Math.max(stored.calm, best.calm),
    };
    if (value <= updated[mode]) {
      setBest(updated);
      return "";
    }
    updated[mode] = value;
    setBest(updated);
    try {
      localStorage.setItem(key, JSON.stringify(updated));
    } catch {
      // Keep the record for the current session.
    }
    return " Новий рекорд!";
  }, [best]);

  // A started run or the open calm mode is a round; an untouched strip is not.
  useLayoutEffect(() => {
    hold(calm || take > 0 || kept);
  }, [calm, take, kept, hold]);

  useLayoutEffect(() => {
    if (!calm || !position || done) primary.current?.focus();
    draw(canvas.current!, run.current, calm ? ["порожньо", ...frames.slice(position, position+4)] : undefined);
  }, [calm, position, frames, done]);

  useEffect(() => {
    if (calm || !take) return;
    const state = run.current;
    let last: number | undefined;
    let id: number;
    function tick(now: number) {
      if (document.hidden || state.crashed) return;
      advance(state, last === undefined ? 0 : (now-last)/1000);
      last = now;
      draw(canvas.current!, state);
      setScore(state.score);
      if (state.crashed) {
        locked.current = performance.now()+500;
        const summary = "Стоп, знято! Дубль " + take + ", очки: " + state.score + "." +
          save("run", state.score) + " Торкнись смуги, щоб зняти ще дубль.";
        setResult(summary);
        announce(summary);
      } else id = requestAnimationFrame(tick);
    }
    function resume() {
      cancelAnimationFrame(id);
      last = undefined;
      if (!document.hidden && !state.crashed) id = requestAnimationFrame(tick);
    }
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("visibilitychange", resume);
    };
    // Each take owns its clock, independent of the wake timer and banner.
  }, [take, calm, announce, save]);

  function press() {
    if (performance.now()<locked.current) return;
    if (!take || run.current.crashed) {
      run.current = newRun();
      setResult("");
      setScore(0);
      setTake(take+1);
    }
    jump(run.current);
  }

  function step(by: 1|2) {
    const action = move(frames, position, by);
    const count = score + action.points;
    setScore(count);
    setPosition(action.position);
    const info = action.position === 20
      ? "Знято! Квитків: "+count+" з "+frames.filter(f=>f==="квиток").length+"."+save("calm", count)
      : action.message;
    setMessage(info);
    const n = action.position;
    announce(`Кадр ${n} з 20. ${info} ${n < 20 ? upcoming(n) : ""}`);
  }

  function reset() {
    setFrames(sequence());
    setPosition(0);
    setMessage("");
    setScore(0);
    setResult("");
    setTake(0);
    run.current = newRun();
    locked.current = 0;
  }

  const strip = <canvas width="640" height="280" aria-hidden="true" ref={canvas}/>;
  const accent = "btn-pill btn-pill--accent";
  const ghost = "btn-pill btn-pill--ghost";
  return (
    <div className="coldstart__game" data-calm={calm}>
      <div>
        {calm ? `Кадр ${position} з 20 · квитків ${score}` : `Дубль ${take || 1} · очки ${score}`}
        {record > 0 && " · Рекорд "+record}
      </div>
      {calm ? (
        <div className="coldstart__stage">{strip}</div>
      ) : (
        <button
          className="coldstart__stage"
          ref={primary}
          aria-label="Стрибнути"
          aria-describedby="reaction"
          type="button"
          // A jump starts with the touch, not with lifting the finger, and the
          // click that follows is spent. A take starts with the click: a swipe
          // that scrolls to the buttons below must not start one.
          onPointerDown={(event) => {
            // A press released elsewhere leaves no click to spend.
            pointed.current = false;
            if (event.button || !take || run.current.crashed) return;
            pointed.current = true;
            press();
          }}
          onPointerCancel={() => { pointed.current = false; }}
          onClick={() => {
            if (!pointed.current) press();
            pointed.current = false;
          }}
          onKeyDown={(event) => {
            if ([" ", "Enter", "ArrowUp"].includes(event.key)) {
              event.preventDefault();
              if (!event.repeat) press();
            }
          }}
        >
          {strip}
        </button>
      )}
      {calm ? (
        <>
          <div className="coldstart__msg">
            {message || "Крок бере квиток у наступному кадрі. Стрибок минає один кадр."} {!done && upcoming(position)}
          </div>
          <div className="coldstart__actions">
            {done ? (
              <button className={accent} ref={primary} onClick={reset}>Ще дубль</button>
            ) : (
              <>
                <button className={accent} ref={primary} onClick={() => step(1)}>Крок</button>
                <button className={ghost} onClick={() => step(2)}>Стрибок через кадр</button>
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <span hidden id="reaction">Гра на швидкість реакції. Є спокійний варіант: кнопка «Без поспіху».</span>
          <div className="coldstart__msg">
            {result || (take ? "Торкнись або натисни пробіл: стрибок." : "Натисни на смугу або пробіл, щоб покотити.")}
          </div>
        </>
      )}
      <div className="coldstart__bottom">
        {notice ? (
          <>
            <div>{notice}</div>
            <button className={accent} onClick={leave}>Перейти на сайт</button>
          </>
        ) : (
          <>
            {progress}
            {(calm || !take) && (
              <div className="coldstart__actions">
                <button
                  aria-pressed={calm}
                  className={ghost}
                  onClick={() => {
                    reset();
                    if (stranded) keep(true);
                    setCalm(!calm);
                  }}
                >
                  Без поспіху
                </button>
                <button className={ghost} onClick={skip}>Пропустити гру</button>
              </div>
            )}
            {stranded && <button className={accent} onClick={leave}>Перейти на сайт</button>}
          </>
        )}
      </div>
    </div>
  );
}
