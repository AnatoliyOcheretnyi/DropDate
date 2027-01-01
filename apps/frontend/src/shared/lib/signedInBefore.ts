/** No personal data: only that somebody has signed in from this browser. */
export const SIGNED_IN_KEY = "dropdate:signed-in";

export function markSignedIn() {
  try {
    localStorage.setItem(SIGNED_IN_KEY, "1");
  } catch {
    // Without storage the person is treated as new.
  }
}

export function hasSignedInBefore() {
  try {
    return localStorage.getItem(SIGNED_IN_KEY) === "1";
  } catch {
    return false;
  }
}
