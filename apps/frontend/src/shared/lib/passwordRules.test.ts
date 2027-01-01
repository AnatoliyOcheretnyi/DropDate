import { describe, expect, it } from "vitest";
import { checkPassword, isPasswordTooLong } from "./passwordRules";

const met = (value: string) =>
  Object.entries(checkPassword(value))
    .filter(([, ok]) => ok)
    .map(([rule]) => rule);

describe("password rules, as the server applies them", () => {
  it("marks each condition on its own", () => {
    expect(met("")).toEqual([]);
    expect(met("abc")).toEqual(["lower"]);
    expect(met("Abcdef1!")).toEqual(["length", "upper", "lower", "digit", "special"]);
  });

  it("counts the length in bytes, not characters", () => {
    expect(checkPassword("абв").length).toBe(false);
    expect(checkPassword("абвг").length).toBe(true);
    expect(checkPassword("Abc1!é").length).toBe(false);
    expect(checkPassword("Abc1!éé").length).toBe(true);
  });

  it("knows only Latin letters; Cyrillic and a space are special characters", () => {
    expect(met("ЖЖЖЖжжжж")).toEqual(["length", "special"]);
    expect(checkPassword("Abcdefg1 ").special).toBe(true);
    expect(checkPassword("Abcdefg1").special).toBe(false);
    // An Arabic-Indic digit is not a digit for the server.
    expect(checkPassword("٣").digit).toBe(false);
  });

  it("stops at the 72 bytes bcrypt takes", () => {
    expect(isPasswordTooLong("a".repeat(72))).toBe(false);
    expect(isPasswordTooLong("a".repeat(73))).toBe(true);
    expect(isPasswordTooLong("я".repeat(37))).toBe(true);
  });
});
