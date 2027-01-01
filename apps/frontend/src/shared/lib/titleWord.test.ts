import { describe, expect, it } from "vitest";
import { authCopy } from "../../widgets/authCopy";
import { titleWord } from "./titleWord";

describe("titleWord", () => {
  it.each([
    [1, "фільм чи серіал"],
    [21, "фільм чи серіал"],
    [2, "фільми чи серіали"],
    [24, "фільми чи серіали"],
    [0, "фільмів чи серіалів"],
    [5, "фільмів чи серіалів"],
    [11, "фільмів чи серіалів"],
    [12, "фільмів чи серіалів"],
  ])("%i", (count, word) => {
    expect(titleWord(count)).toBe(word);
  });

  it("heads the sign-up window with films alone or with series too", () => {
    expect([1, 3, 5].map((count) => authCopy.saveReason(count, false))).toEqual([
      "Збережи 1 фільм чи серіал",
      "Збережи 3 фільми чи серіали",
      "Збережи 5 фільмів чи серіалів",
    ]);
    expect(authCopy.saveReason(2, true)).toBe("Збережи 2 фільми");
  });
});
