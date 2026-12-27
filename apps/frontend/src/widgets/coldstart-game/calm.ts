export type Frame = "порожньо" | "квиток" | "хлопавка";

export function sequence(random = Math.random) {
  const frames: Frame[] = [];
  while (frames.length < 20) {
    const n = random();
    frames.push(n < .35 ? "порожньо" : n < .65 ? "квиток" :
      frames[frames.length - 1] === "хлопавка" ? "порожньо" : "хлопавка");
  }
  return frames;
}

export function move(frames: Frame[], position: number, step: 1 | 2) {
  const target = Math.min(20, position + step);
  // Jumping from frame 19 lands past frame 20, even if 20 is blocked.
  const frame = frames[position + step - 1];
  if (frame === "хлопавка") return { position, message: "Тут хлопавка: спробуй інший хід.", points: 0 };
  const points = Number(frame === "квиток");
  return { position: target, points, message: points ? "Квиток твій." : "" };
}
