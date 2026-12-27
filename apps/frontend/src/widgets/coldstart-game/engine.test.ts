import { describe, expect, it } from "vitest";
import { advance, jump, newRun } from "./engine";

describe("reel", () => {
  it("flies for 560 ms and ignores an airborne jump", () => {
    const run = newRun();
    jump(run);
    for (let i = 0; i < 3; i++) advance(run, .09);
    expect(run.height).toBeCloseTo(58.725);
    jump(run);
    for (let i = 0; i < 3; i++) advance(run, .1);
    expect(run.height).toBe(0);
  });

  it("keeps gaps playable, caps speed and introduces reels after 12 seconds", () => {
    const run = newRun();
    let last = run.next;
    for (let i = 0; i < 470; i++) {
      run.items = [];
      advance(run, .1, () => .99);
      if (run.next !== last) {
        const at = last;
        expect(run.items[0].kind).toBe(run.time < 12 ? "popcorn" : "reels");
        const gap = run.next - at;
        const [min,max] = at < 10 ? [1.1,1.9] : at < 25 ? [.95,1.6] : [.85,1.4];
        expect(gap).toBeGreaterThanOrEqual(min);
        expect(gap).toBeLessThanOrEqual(max);
        last = run.next;
      }
    }
    const before = run.distance;
    advance(run, 10);
    expect(run.distance - before).toBeCloseTo(21);
  });

  it("counts a ticket and a cleared obstacle once, then freezes on contact", () => {
    const run = newRun();
    run.items.push({kind:"ticket", x:70}, {kind:"clapper", x:70});
    jump(run);
    for (let i = 0; i < 7; i++) advance(run,.1);
    expect(run.score).toBe(4);
    run.items.push({kind:"popcorn",x:60});
    advance(run,.1);
    expect(run.crashed).toBe(true);
    const time = run.time;
    advance(run,.1);
    expect(run.time).toBe(time);
  });
});
