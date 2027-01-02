import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copy } from "../shared/lib/strings";
import { queueGuestSave, useGuestSaves } from "../features/saved/store/guestSaves";
import { SIGNED_IN_KEY } from "../shared/lib/signedInBefore";
import { AuthError } from "../shared/state/auth";
import { AuthModal } from "./AuthModal";
import { authCopy } from "./authCopy";

const track = vi.fn();
const requestApi = vi.fn();
const login = vi.fn();
const register = vi.fn();
vi.mock("../shared/lib/analytics", () => ({
  track: (...args: unknown[]) => track(...args),
}));
vi.mock("../shared/api/http", () => ({
  requestApi: (config: unknown) => requestApi(config),
}));
vi.mock("../shared/state/auth", () => ({
  AuthError: class extends Error {
    constructor(
      message: string,
      public code?: string,
      public status?: number,
    ) {
      super(message);
    }
  },
  useAuth: () => ({ login, register }),
}));

beforeEach(() => {
  track.mockReset();
  requestApi.mockReset();
  login.mockReset();
  register.mockReset();
  localStorage.clear();
  useGuestSaves.setState({ items: [] });
});
afterEach(cleanup);

const emailInput = () => screen.getByLabelText(copy.auth.emailLabel);
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

function openForgot(email = " Me@Example.com ") {
  render(<AuthModal isOpen initialMode="login" onClose={() => {}} />);
  fireEvent.change(emailInput(), { target: { value: email } });
  click(authCopy.forgotLink);
}

it("keeps the typed address and shows the neutral text for a 202", async () => {
  requestApi.mockResolvedValue({ ok: true, status: 202, payload: null });
  openForgot();
  expect(emailInput()).toHaveFocus();
  expect(emailInput()).toHaveValue("Me@Example.com");

  await act(async () => click(copy.auth.forgotSubmit));

  expect(requestApi).toHaveBeenCalledWith(
    expect.objectContaining({
      url: "/api/auth/password/forgot",
      method: "POST",
      data: { email: "me@example.com" },
    }),
  );
  expect(screen.getByText(copy.auth.forgotSent)).toHaveFocus();

  click(copy.auth.forgotBack);
  expect(screen.getByRole("button", { name: authCopy.forgotLink })).toHaveFocus();
});

it.each([
  [400, { code: "invalid_email", error: "bad" }, copy.auth.errorInvalidEmail],
  [429, { error: "rate limit exceeded" }, copy.auth.errorTooManyRequests],
  [503, { code: "email_unavailable" }, copy.auth.errorServiceUnavailable],
  [502, { message: "no backend" }, copy.auth.errorServiceUnavailable],
  [404, { message: "older backend" }, copy.auth.errorGeneric],
])("answers %i with its own text", async (status, payload, text) => {
  requestApi.mockResolvedValue({ ok: false, status, payload });
  openForgot();

  await act(async () => click(copy.auth.forgotSubmit));

  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(screen.queryByText(copy.auth.forgotSent)).toBeNull();
});

it("says nothing about the server when the request fails", async () => {
  requestApi.mockRejectedValue(new Error("Network Error"));
  openForgot();

  await act(async () => click(copy.auth.forgotSubmit));

  expect(screen.getByRole("alert")).toHaveTextContent(copy.auth.errorGeneric);
});

it("sends once and drops an answer that arrives after going back", async () => {
  let answer: (value: unknown) => void = () => {};
  requestApi.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  openForgot();

  click(copy.auth.forgotSubmit);
  const busy = screen.getByRole("button", { name: copy.auth.loading });
  expect(busy).toBeDisabled();
  fireEvent.click(busy);
  expect(requestApi).toHaveBeenCalledTimes(1);

  click(copy.auth.forgotBack);
  await act(async () => answer({ ok: true, status: 202, payload: null }));
  expect(screen.queryByText(copy.auth.forgotSent)).toBeNull();
});

const passwordInput = () => screen.getByLabelText(copy.auth.passwordLabel);
const title = () => document.getElementById(
  screen.getByRole("dialog").getAttribute("aria-labelledby")!,
)!;
const type = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });
const submit = () =>
  act(async () => {
    fireEvent.submit(passwordInput().closest("form")!);
  });
const open = (props: Partial<Parameters<typeof AuthModal>[0]> = {}) =>
  render(<AuthModal isOpen onClose={() => {}} {...props} />);
const failed = (code?: string, status?: number) =>
  new (AuthError as unknown as new (
    message: string,
    code?: string,
    status?: number,
  ) => Error)("raw server text", code, status);
const film = (tmdbId: number, mediaType: "movie" | "tv" = "movie") => ({
  tmdbId,
  mediaType,
  title: `Тайтл ${tmdbId}`,
  status: "released" as const,
  nextRelease: "",
});

it("starts a new browser on a new account and a known one on sign-in", () => {
  open();
  expect(passwordInput()).toHaveAttribute("autocomplete", "new-password");
  expect(emailInput()).toHaveAttribute("autocomplete", "email");
  expect(screen.getByRole("dialog")).toHaveFocus();
  cleanup();

  localStorage.setItem(SIGNED_IN_KEY, "1");
  open();
  expect(passwordInput()).toHaveAttribute("autocomplete", "current-password");
  cleanup();

  open({ initialMode: "register" });
  expect(passwordInput()).toHaveAttribute("autocomplete", "new-password");
});

it("says why in the heading", () => {
  open();
  expect(title()).toHaveTextContent(authCopy.generalReason);
  cleanup();

  open({ reason: "friends" });
  expect(title()).toHaveTextContent(authCopy.friendsReason);
  cleanup();

  queueGuestSave(film(1), ["watchlist"]);
  queueGuestSave(film(2), ["watchlist"]);
  open();
  expect(title()).toHaveTextContent("Збережи 2 фільми");
  cleanup();

  queueGuestSave(film(3, "tv"), ["watchlist"]);
  open();
  expect(title()).toHaveTextContent("Збережи 3 фільми чи серіали");
  cleanup();

  useGuestSaves.setState({ items: [] });
  localStorage.clear();
  queueGuestSave(film(4), ["follow"]);
  open();
  expect(title()).toHaveTextContent(authCopy.remindReason);
});

it("has one password field that can be shown, and rules that follow typing", () => {
  open();
  expect(document.querySelectorAll('input[name="password"]')).toHaveLength(1);
  expect(document.querySelectorAll('input[type="password"]')).toHaveLength(1);
  const rule = (text: string) => screen.getByText(text).closest("li")!;
  expect(rule(authCopy.rules.upper)).toHaveTextContent(authCopy.ruleUnmet);
  type(passwordInput(), "A");
  expect(rule(authCopy.rules.upper)).toHaveTextContent(`: ${authCopy.ruleMet}`);
  expect(rule(authCopy.rules.length)).toHaveTextContent(authCopy.ruleUnmet);
  expect(passwordInput()).toHaveAccessibleDescription(/Щонайменше 8 символів/);

  click(copy.auth.showPassword);
  expect(passwordInput()).toHaveAttribute("type", "text");
  click(copy.auth.hidePassword);
  expect(passwordInput()).toHaveAttribute("type", "password");
});

it("links to the terms and the privacy policy without leaving the form", () => {
  open();
  for (const [name, href] of [
    [authCopy.terms, "/terms"],
    [authCopy.privacy, "/privacy"],
  ]) {
    const link = screen.getByRole("link", { name });
    expect(link).toHaveAttribute("href", href);
    expect(link).toHaveAttribute("target", "_blank");
  }
});

it("puts each problem beside its field and focuses the first", async () => {
  open();
  await submit();
  expect(emailInput()).toHaveFocus();
  expect(emailInput()).toHaveAccessibleDescription(authCopy.emailEmpty);
  expect(passwordInput()).toHaveAccessibleDescription(
    new RegExp(authCopy.passwordEmpty),
  );

  // Correcting one field must not pull the focus to the other.
  type(emailInput(), "me@example.com");
  expect(emailInput()).toHaveFocus();
  expect(emailInput()).toHaveAttribute("aria-invalid", "false");

  type(passwordInput(), "abc");
  await submit();
  expect(passwordInput()).toHaveFocus();
  expect(passwordInput()).toHaveAccessibleDescription(
    new RegExp(authCopy.passwordUnmet),
  );

  type(passwordInput(), "Aa1!" + "x".repeat(69));
  await submit();
  expect(passwordInput()).toHaveAccessibleDescription(
    new RegExp(copy.auth.errorPasswordTooLong),
  );
  expect(register).not.toHaveBeenCalled();
});

it("does not hold an old password to the new rules", async () => {
  login.mockResolvedValue(undefined);
  const onClose = vi.fn();
  open({ initialMode: "login", onClose });
  type(emailInput(), "me@example.com");
  type(passwordInput(), "old");
  await submit();
  expect(login).toHaveBeenCalledWith("me@example.com", "old");
  expect(onClose).toHaveBeenCalled();
});

it.each([
  ["email_exists", 409, "email", copy.auth.errorEmailExists],
  ["invalid_email", 400, "email", copy.auth.errorInvalidEmail],
  ["weak_password", 400, "password", copy.auth.errorWeakPassword],
  ["invalid_credentials", 401, "password", authCopy.wrongCredentials],
  [undefined, 429, "form", copy.auth.errorTooManyRequests],
  [undefined, 503, "form", copy.auth.errorServiceUnavailable],
  [undefined, 404, "form", copy.auth.errorGeneric],
])("answers %s %i beside the %s", async (code, status, place, text) => {
  register.mockRejectedValue(failed(code, status));
  open();
  type(emailInput(), "me@example.com");
  type(passwordInput(), "Abcdef1!");
  await submit();

  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent(text);
  expect(screen.queryByText("raw server text")).toBeNull();
  if (place === "form") expect(alert).toHaveFocus();
  else {
    const input = place === "email" ? emailInput() : passwordInput();
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription(new RegExp(text.slice(0, 15)));
  }
});

it("says where the letter went and sends it again", async () => {
  register.mockResolvedValue({
    status: "verification_required",
    message: "verify your email to continue",
  });
  requestApi.mockResolvedValue({ ok: true, status: 202, payload: { status: "sent" } });
  open();
  type(emailInput(), " Me@Example.com ");
  type(passwordInput(), "Abcdef1!");
  await submit();

  expect(screen.getByText("me@example.com")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: copy.auth.verifyTitle })).toHaveFocus();
  // The letter may be opened in another browser, which has nothing saved.
  expect(
    screen.getByText(/додасться, коли ввійдеш у тому браузері, де зберігав/),
  ).toBeInTheDocument();
  expect(screen.queryByText("verify your email to continue")).toBeNull();

  await act(async () => click(copy.auth.verifyResend));
  expect(requestApi).toHaveBeenCalledWith(
    expect.objectContaining({
      url: "/api/auth/verify/resend",
      data: { email: "me@example.com" },
    }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(copy.auth.verifyResent);
  const waiting = screen.getByRole("button", {
    name: copy.auth.verifyResendCooldown(60),
  });
  expect(waiting).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(waiting);
  expect(requestApi).toHaveBeenCalledTimes(1);

  click(copy.auth.verifyBackLogin);
  expect(emailInput()).toHaveFocus();
  expect(passwordInput()).toHaveAttribute("autocomplete", "current-password");
});

it("does not claim a letter was sent to an unconfirmed address at sign-in", async () => {
  login.mockRejectedValue(failed("email_not_verified", 403));
  requestApi.mockResolvedValue({
    ok: false,
    status: 429,
    payload: { details: { retryAfterSeconds: 42 } },
  });
  open({ initialMode: "login" });
  type(emailInput(), "me@example.com");
  type(passwordInput(), "Abcdef1!");
  await submit();

  expect(screen.getByRole("dialog")).toHaveTextContent(authCopy.unverifiedAfter);
  expect(screen.getByRole("dialog")).not.toHaveTextContent(authCopy.sentTo);
  await act(async () => click(copy.auth.verifyResend));
  expect(screen.getByRole("status")).toHaveTextContent(authCopy.resendTooSoon);
  expect(
    screen.getByRole("button", { name: copy.auth.verifyResendCooldown(42) }),
  ).toBeInTheDocument();

  // A tab leaves the panel too.
  click(copy.auth.submitRegister);
  expect(passwordInput()).toBeInTheDocument();
});

it("keeps one sign-in at a time, also across closing and opening again", async () => {
  let answer = () => {};
  login.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)));
  const view = open({ initialMode: "login" });
  type(emailInput(), "a@example.com");
  type(passwordInput(), "first");
  await submit();
  expect(screen.getByRole("button", { name: copy.auth.loginTitle })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: copy.auth.submitRegister }),
  ).toBeDisabled();

  view.rerender(<AuthModal isOpen={false} initialMode="login" onClose={() => {}} />);
  view.rerender(<AuthModal isOpen initialMode="login" onClose={() => {}} />);
  type(emailInput(), "b@example.com");
  type(passwordInput(), "second");
  await submit();
  expect(login).toHaveBeenCalledTimes(1);

  await act(async () => answer());
  await submit();
  expect(login).toHaveBeenCalledTimes(2);
});

const counted = () => track.mock.calls.map(([event]) => event);
const fill = () => {
  type(emailInput(), "me@example.com");
  type(passwordInput(), "Abcdef1!");
};

it("counts the new-account form once for one opening, not the sign-in one", () => {
  const view = open({ initialMode: "login" });
  expect(track).not.toHaveBeenCalled();
  click(copy.auth.submitRegister);
  click(copy.auth.loginTitle);
  click(copy.auth.submitRegister);
  expect(track.mock.calls).toEqual([["signup_opened", { surface: "guest_home" }]]);

  view.rerender(<AuthModal isOpen={false} initialMode="login" onClose={() => {}} />);
  view.rerender(<AuthModal isOpen initialMode="register" onClose={() => {}} />);
  expect(counted()).toEqual(["signup_opened", "signup_opened"]);
});

it.each([
  ["a session", { status: "authenticated" }],
  ["a letter to confirm", { status: "verification_required" }],
])("counts a sign-up that ends in %s, without what was typed", async (_, result) => {
  register.mockResolvedValue(result);
  open();
  await submit();
  expect(counted()).toEqual(["signup_opened"]);
  fill();
  await submit();
  expect(track.mock.calls).toEqual(
    ["signup_opened", "signup_submitted", "signup_completed"].map((event) => [
      event,
      { surface: "guest_home" },
    ]),
  );
});

it("counts each new attempt after a refusal, and no completion", async () => {
  register.mockRejectedValue(failed("email_exists", 409));
  open();
  fill();
  await submit();
  await submit();
  expect(counted()).toEqual(["signup_opened", "signup_submitted", "signup_submitted"]);
});

it("counts a completion that arrives after the window was closed", async () => {
  let answer!: (value: unknown) => void;
  register.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const view = open();
  fill();
  await submit();
  view.rerender(<AuthModal isOpen={false} onClose={() => {}} />);
  await act(async () => answer({ status: "verification_required" }));
  expect(counted()).toEqual(["signup_opened", "signup_submitted", "signup_completed"]);
});

it("counts nothing for sign-in or password recovery", async () => {
  login.mockResolvedValue(undefined);
  requestApi.mockResolvedValue({ ok: true, status: 202, payload: null });
  open({ initialMode: "login" });
  fill();
  await submit();
  click(authCopy.forgotLink);
  await act(async () => click(copy.auth.forgotSubmit));
  expect(track).not.toHaveBeenCalled();
});
