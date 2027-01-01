// Mirrors validatePassword in apps/backend/internal/auth/service.go. The server
// counts the length in bytes, knows only Latin letters and ASCII digits, and
// takes any other character (a space, a Cyrillic letter) as a special one.
const MIN_BYTES = 8;
// bcrypt refuses a longer password, which the server answers with a 500.
const MAX_BYTES = 72;

export type PasswordRule = "length" | "upper" | "lower" | "digit" | "special";

const byteLength = (value: string) => new TextEncoder().encode(value).length;

export function checkPassword(value: string): Record<PasswordRule, boolean> {
  return {
    length: byteLength(value) >= MIN_BYTES,
    upper: /[A-Z]/.test(value),
    lower: /[a-z]/.test(value),
    digit: /[0-9]/.test(value),
    special: /[^A-Za-z0-9]/.test(value),
  };
}

export const isPasswordTooLong = (value: string) => byteLength(value) > MAX_BYTES;
