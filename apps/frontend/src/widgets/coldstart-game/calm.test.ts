import { expect, it } from "vitest";
import { move, sequence } from "./calm";

it("always leaves a legal move through twenty frames", () => {
  const frames = sequence(() => .9);
  expect(frames).toHaveLength(20);
  for (let i = 0; i < 20; i+=2) {
    expect(move(frames,i,1)).toMatchObject({position:i,points:0});
    expect(move(frames,i,2).position).toBe(i+2);
  }
});

it("only collects tickets where the reel lands", () => {
  const frames = sequence(() => .4);
  expect(move(frames,0,2)).toEqual({position:2,points:1,message:"Квиток твій."});
  expect(move(frames,19,1).points).toBe(1);
  expect(move(sequence(()=>.1),0,1).points).toBe(0);
});

it("can jump over a blocked last frame without taking a skipped ticket", () => {
  const frames = sequence(() => .4);
  expect(move(frames, 19, 2)).toMatchObject({ position: 20, points: 0 });
  frames[19] = "хлопавка";
  expect(move(frames, 19, 1)).toMatchObject({ position: 19, points: 0 });
  expect(move(frames, 19, 2)).toMatchObject({ position: 20, points: 0 });
});
