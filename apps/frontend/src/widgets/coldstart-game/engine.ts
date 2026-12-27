export const sizes = {
  clapper: [24, 26],
  popcorn: [20, 30],
  reels: [20, 38],
  ticket: [16, 10],
} as const;

export type Item = keyof typeof sizes;
export function newRun() {
  return {
    time: 0, distance: 0, next: 0.4, height: 0, velocity: 0,
    score: 0, crashed: false,
    items: [] as { kind: Item; x: number; passed?: boolean }[],
  };
}
export type Run = ReturnType<typeof newRun>;

export function jump(run: Run) {
  if (!run.height && !run.crashed) run.velocity = 420;
}

function spawn(run: Run, random: () => number) {
  const choices: Item[] = ["clapper", "popcorn"];
  if (run.time >= 12) choices.push("reels");
  run.items.push({ kind: choices[Math.floor(random() * choices.length)], x: 320 });
  const [min, range] = run.time < 10 ? [1.1, .8] :
    run.time < 25 ? [.95, .65] : [.85, .55];
  const gap = min + random() * range;
  if (random() < .3) {
    run.items.push({ kind: "ticket", x: 320 + gap * Math.min(210, 120 + run.time * 2 + gap) / 2 });
  }
  run.next += gap;
}

export function advance(run: Run, elapsed: number, random = Math.random) {
  let remaining = Math.min(.1, elapsed);
  while (remaining > 0 && !run.crashed) {
    const dt = Math.min(remaining, 1 / 120);
    remaining -= dt;
    const dx = Math.min(210, 120 + run.time * 2) * dt;
    run.distance += dx;
    run.time += dt;
    run.height = Math.max(0, run.height + (run.velocity - 750 * dt) * dt);
    run.velocity = run.height ? run.velocity - 1500 * dt : 0;
    if (run.time >= run.next) spawn(run, random);
    run.items = run.items.filter((item) => {
      item.x -= dx;
      const [width, height] = sizes[item.kind];
      const ticket = item.kind === "ticket";
      const offset = Math.max(0, Math.abs(item.x - 40) - width / 2);
      const vertical = ticket ? Math.max(0, Math.abs(run.height - 46) - height / 2)
        : Math.max(0, run.height + 13 - height);
      if (offset ** 2 + vertical ** 2 <= 100) {
        if (ticket) {
          run.score += 3;
          return false;
        }
        run.crashed = true;
      }
      if (!ticket && !item.passed && item.x + width / 2 < 30) {
        item.passed = true;
        run.score++;
      }
      return item.x + width / 2 >= 0;
    });
  }
}
