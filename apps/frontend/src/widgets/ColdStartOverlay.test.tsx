import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetBackendWake, useWakeStore } from "../shared/state/backendWake";
import { ColdStartOverlay } from "./ColdStartOverlay";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}")),
  );
});
afterEach(() => {
  cleanup();
  resetBackendWake();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const show = (status: "waking" | "idle") =>
  act(async () => {
    useWakeStore.setState({ status, startedAt: Date.now() });
  });

describe("cold start overlay", () => {
  it("stays away from a quiet screen until that screen is left", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    render(<ColdStartOverlay />);
    useWakeStore.setState({ quiet: true });
    await show("waking");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "a", cancelable: true, bubbles: true }),
      ),
    ).toBe(true);
    expect(document.documentElement.style.overflow).toBe("");

    await act(async () => useWakeStore.setState({ quiet: false }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    resetBackendWake();
    expect(useWakeStore.getState().quiet).toBe(false);
  });

  it("keeps input away from the page and gives it back when it closes", async () => {
    const input = document.createElement("input");
    document.body.append(input);
    const onKey = vi.fn();
    const onClick = vi.fn();
    document.addEventListener("keydown", onKey);
    input.addEventListener("click", onClick);
    input.focus();
    document.body.style.overflow = "clip";

    render(<ColdStartOverlay />);
    await show("waking");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    const press = (key: string, init: KeyboardEventInit = {}) =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      );
    expect(press("Escape")).toBe(false);
    expect(press("Tab")).toBe(false);
    expect(press("a")).toBe(false);
    expect(press("v", { metaKey: true })).toBe(false);
    expect(press("r", { ctrlKey: true })).toBe(true);
    input.click();
    expect(onKey).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveFocus();
    expect(document.documentElement.style.overflow).toBe("hidden");

    await show("idle");
    expect(input).toHaveFocus();
    expect(press("a")).toBe(true);
    input.click();
    expect(onKey).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("clip");
    document.removeEventListener("keydown", onKey);
  });

  async function openGame() {
    vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockReturnValue(null);
    vi.spyOn(Math,"random").mockReturnValue(.5);
    vi.spyOn(document,"hidden","get").mockReturnValue(false);
    let tick: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame",(fn: FrameRequestCallback)=>{
      tick = fn;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame",()=>{tick=undefined});
    let time = 0;
    function advance(ms: number) {
      act(()=>{
        const end = time+ms;
        while (time < end) {
          time+=10;
          tick?.(time);
        }
      });
    }
    render(<ColdStartOverlay/>);
    await show("waking");
    fireEvent.click(await screen.findByRole("button",{name:/Зіграти/}));
    const stage = screen.getByRole("button",{name:"Стрибнути"});
    return {stage,advance};
  }

  it("returns focus to play on skip and redirects focus stolen by the page", async () => {
    const { stage } = await openGame();
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    expect(stage).toHaveFocus();
    fireEvent.keyDown(stage, { key: "Escape" });
    expect(screen.getByRole("button", { name: /Зіграти/ })).toHaveFocus();
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("traps focus and keeps game events away from underlying dialogs",async()=>{
    const {stage} = await openGame();
    const listener = vi.fn();
    document.addEventListener("mousedown",listener);
    document.addEventListener("keydown",listener);
    expect(stage).toHaveFocus();
    fireEvent.mouseDown(stage);
    fireEvent.keyDown(stage,{key:"Tab",shiftKey:true});
    expect(screen.getByText("Пропустити гру")).toHaveFocus();
    fireEvent.keyDown(document.activeElement!,{key:"Tab"});
    expect(stage).toHaveFocus();
    fireEvent.keyDown(stage,{key:"Enter",repeat:true});
    expect(screen.getByText(/Натисни на смугу/)).toBeVisible();
    fireEvent.keyDown(stage,{key:"Enter"});
    expect(screen.getByText(/Торкнись або/)).toBeInTheDocument();
    expect(listener).not.toHaveBeenCalled();
    document.removeEventListener("mousedown",listener);
    document.removeEventListener("keydown",listener);
  });

  it("keeps moving through ready and idle, accepts a jump, scores, crashes and announces recovery once",async()=>{
    const {stage,advance} = await openGame();
    fireEvent.click(stage);
    advance(1100);
    const status = screen.getByRole("status");
    const announcements:string[] = [];
    const observer = new MutationObserver(()=>{
      if (status.textContent?.includes("відновлено")) announcements.push(status.textContent);
    });
    observer.observe(status,{childList:true,subtree:true,characterData:true});
    act(()=>useWakeStore.setState({status:"ready",ended:"awake"}));
    expect(status).toHaveTextContent(/відновлено/);
    expect(stage).toHaveFocus();
    advance(1300);
    await show("idle");
    fireEvent.keyDown(stage,{key:" "});
    advance(550);
    expect(screen.getByText(/^Дубль 1 · очки 1/)).toBeInTheDocument();
    advance(1700);
    expect(screen.getByText(/Стоп, знято/,{selector:".coldstart__msg"})).toBeVisible();
    expect(announcements).toHaveLength(1);
    observer.disconnect();
    fireEvent.click(screen.getByText("Перейти на сайт"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("jumps when the finger lands and spends the click that follows", async () => {
    const { stage, advance } = await openGame();
    const cleared = () => screen.queryByText(/^Дубль 1 · очки [1-9]/);
    fireEvent.pointerDown(stage);
    fireEvent.pointerUp(stage);
    fireEvent.click(stage, { detail: 1 });
    expect(screen.getByText(/^Торкнись або натисни пробіл/)).toBeVisible();
    advance(2400);
    // The finger stays on the strip: the reel is already in the air.
    fireEvent.pointerDown(stage);
    advance(550);
    expect(cleared()).toBeInTheDocument();
    advance(1700);
    expect(screen.getByText(/Стоп, знято/, { selector: ".coldstart__msg" })).toBeVisible();
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 600);
    // Lifting the finger that jumped in the first take does not start another.
    fireEvent.click(stage, { detail: 1 });
    expect(screen.getByText(/^Дубль 1/)).toBeInTheDocument();
    fireEvent.pointerDown(stage);
    fireEvent.click(stage, { detail: 1 });
    expect(screen.getByText(/^Дубль 2/)).toBeInTheDocument();
  });

  it("lets an idle game close normally after readiness", async () => {
    await openGame();
    act(() => useWakeStore.setState({ status: "ready", ended: "awake" }));
    expect(screen.getByRole("status")).toHaveTextContent("Сайт готовий.");
    expect(screen.queryByRole("button")).toBeNull();
    await show("idle");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes by itself when calm mode was left without a move", async () => {
    await openGame();
    fireEvent.click(screen.getByText("Без поспіху"));
    fireEvent.click(screen.getByText("Без поспіху"));
    act(() => useWakeStore.setState({ status: "ready", ended: "awake" }));
    expect(screen.getByRole("status")).toHaveTextContent("Сайт готовий.");
    await show("idle");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not repeat the recovery message when the network drops later", async () => {
    const { stage, advance } = await openGame();
    fireEvent.click(stage);
    act(() => useWakeStore.setState({ status: "ready", ended: "awake" }));
    advance(4000);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/Стоп, знято/);
    const connection = vi.spyOn(navigator, "onLine", "get");
    connection.mockReturnValue(false);
    act(() => { fireEvent(window, new Event("offline")); });
    connection.mockReturnValue(true);
    act(() => { fireEvent(window, new Event("online")); });
    expect(status).toHaveTextContent(/Стоп, знято/);
  });

  it("offers the exit offline and claims nothing while the reconnect check runs", async () => {
    const { stage } = await openGame();
    fireEvent.click(stage);
    const connection = vi.spyOn(navigator, "onLine", "get");
    connection.mockReturnValue(false);
    act(() => { fireEvent(window, new Event("offline")); });
    act(() => useWakeStore.setState({ status: "idle", ended: "offline" }));
    expect(screen.getByText("Перейти на сайт")).toBeVisible();
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(() => {}));
    connection.mockReturnValue(true);
    await act(async () => { fireEvent(window, new Event("online")); });
    expect(screen.queryByText(/Сервер поки не відповідає/)).toBeNull();
    fireEvent.click(screen.getByText("Перейти на сайт"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("retains the take past the three-minute limit and allows immediate exit",async()=>{
    const {stage,advance} = await openGame();
    fireEvent.click(stage);
    advance(1000);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    advance(5000);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    advance(1400);
    act(()=>useWakeStore.setState({status:"idle",startedAt:null,ended:"limit"}));
    expect(screen.getByText(/^Сервер поки/,{selector:".coldstart__bottom > div"})).toBeVisible();
    fireEvent.click(stage);
    advance(550);
    expect(screen.getByText(/^Дубль 1 · очки 1/)).toBeVisible();
    fireEvent.keyDown(stage,{key:"Escape"});
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  /** The network drops and ends the wait while the game keeps the dialog. */
  function dropNetwork() {
    const connection = vi.spyOn(navigator, "onLine", "get");
    const set = async (online: boolean) => {
      connection.mockReturnValue(online);
      await act(async () => { fireEvent(window, new Event(online ? "online" : "offline")); });
    };
    return { set };
  }

  it("keeps focus inside when the offline exit goes away", async () => {
    const { stage } = await openGame();
    fireEvent.click(stage);
    const { set } = dropNetwork();
    await set(false);
    act(() => useWakeStore.setState({ status: "idle", ended: "offline" }));
    screen.getByText("Перейти на сайт").focus();
    act(() => useWakeStore.setState({ status: "waking", ended: null }));
    expect(screen.queryByText("Перейти на сайт")).toBeNull();
    expect(stage).toHaveFocus();
  });

  it("speaks of the recovery once when the network drops again after it", async () => {
    const { stage } = await openGame();
    fireEvent.click(stage);
    const { set } = dropNetwork();
    await set(false);
    act(() => useWakeStore.setState({ status: "idle", ended: "offline" }));
    const status = screen.getByRole("status");
    const spoken: string[] = [];
    const observer = new MutationObserver(() => spoken.push(status.textContent ?? ""));
    observer.observe(status, { childList: true, subtree: true, characterData: true });
    await set(true);
    await screen.findByText(/^З’єднання відновлено.*далі\.$/);
    await set(false);
    await set(true);
    observer.disconnect();
    expect(screen.getByText(/^З’єднання відновлено.*далі\.$/)).toBeVisible();
    expect(spoken.filter((text) => text.includes("відновлено"))).toHaveLength(1);
  });

  it("stays open when the mode is switched after the wait ended offline", async () => {
    await openGame();
    fireEvent.click(screen.getByText("Без поспіху"));
    const { set } = dropNetwork();
    await set(false);
    act(() => useWakeStore.setState({ status: "idle", ended: "offline" }));
    fireEvent.click(screen.getByText("Без поспіху"));
    expect(screen.getByRole("button", { name: "Стрибнути" })).toBeVisible();
    expect(screen.getByText("Перейти на сайт")).toBeVisible();
  });

  it("holds an offline take and probes once when the browser reconnects", async () => {
    const { stage, advance } = await openGame();
    fireEvent.click(stage);
    const connection = vi.spyOn(navigator, "onLine", "get");
    connection.mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    act(() => useWakeStore.setState({ status: "idle", ended: "offline" }));
    advance(2400);
    expect(screen.getByRole("status")).toHaveTextContent(/Немає мережі/);
    const calls = vi.mocked(fetch).mock.calls.length;
    connection.mockReturnValue(true);
    await act(async () => { fireEvent(window, new Event("online")); });
    expect(fetch).toHaveBeenCalledTimes(calls + 1);
    expect(screen.getByText("Перейти на сайт")).toBeVisible();
    expect(stage).toHaveFocus();
  });

  it("retains the reduced motion turn and focuses replay at the finish",async()=>{
    vi.stubGlobal("matchMedia",()=>({matches:true}));
    vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockReturnValue(null);
    vi.spyOn(Math,"random").mockReturnValue(.5);
    render(<ColdStartOverlay/>);
    await show("waking");
    fireEvent.click(await screen.findByText(/Зіграти/));
    const step = screen.getByText("Крок");
    expect(step).toHaveFocus();
    fireEvent.click(step);
    expect(screen.getByRole("status")).toHaveTextContent("Кадр 1 з 20");
    act(()=>useWakeStore.setState({status:"ready",ended:"awake"}));
    expect(step).toHaveFocus();
    expect(screen.getByText(/^Кадр 1 з 20 ·/)).toBeVisible();
    for(let i=1;i<20;i++) fireEvent.click(step);
    expect(screen.getByText("Ще дубль")).toHaveFocus();
    expect(screen.getByText(/Знято! Квитків: 20 з 20/,{selector:".coldstart__msg"})).toBeVisible();
  });

  it("is layered above every page layer except the offline notice", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory()
          ? files(join(dir, entry.name))
          : entry.name.endsWith(".css")
            ? [join(dir, entry.name)]
            : [],
      );
    const layers = ["src", "app"].flatMap(files).flatMap((file) =>
      [
        ...readFileSync(file, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .matchAll(/([^{}]+)\{([^{}]*)\}/g),
      ].flatMap(([, selector, body]) =>
        [...body.matchAll(/z-index:\s*(-?\d+)/g)].map((match) => ({
          selector: selector.trim(),
          z: Number(match[1]),
        })),
      ),
    );
    const overlay = layers.find((layer) => layer.selector === ".coldstart")!;
    const above = layers.filter(
      (layer) => layer !== overlay && layer.z >= overlay.z,
    );
    expect(above.map((layer) => layer.selector)).toEqual([".offline-notice"]);
  });
});
