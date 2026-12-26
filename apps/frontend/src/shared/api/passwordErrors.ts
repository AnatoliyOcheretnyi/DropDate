import { copy } from "../lib/strings";

type ErrorPayload = {
  code?: string;
  details?: { missing?: unknown };
} | null;

/**
 * Text for a failed password recovery request, chosen by code and status only:
 * the server's own message is English and is never shown.
 */
export function passwordErrorMessage(status: number, payload: ErrorPayload) {
  if (status === 429) return copy.auth.errorTooManyRequests;
  if (status >= 500) return copy.auth.errorServiceUnavailable;
  if (payload?.code === "invalid_email") return copy.auth.errorInvalidEmail;
  if (payload?.code === "weak_password") {
    const missing = payload.details?.missing;
    return Array.isArray(missing) && missing.includes("max_length")
      ? copy.auth.errorPasswordTooLong
      : copy.auth.errorWeakPassword;
  }
  return copy.auth.errorGeneric;
}
