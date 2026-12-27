import { act, cleanup, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWakeStore } from "../shared/state/backendWake";
import { ColdStartOverlay } from "./ColdStartOverlay";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}")),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const show = (status: "waking" | "idle") =>
  act(async () => {
    useWakeStore.setState({ status, startedAt: Date.now() });
  });

describe("cold start overlay", () => {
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
    expect(document.activeElement).toBe(input);
    expect(document.documentElement.style.overflow).toBe("hidden");

    await show("idle");
    expect(press("a")).toBe(true);
    input.click();
    expect(onKey).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.overflow).toBe("");
    expect(document.body.style.overflow).toBe("clip");
    document.removeEventListener("keydown", onKey);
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
