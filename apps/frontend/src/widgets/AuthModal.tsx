"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useGuestSaves, visibleGuestSaves } from "../features/saved/store/guestSaves";
import { passwordErrorMessage } from "../shared/api/passwordErrors";
import { requestApi } from "../shared/api/http";
import { track } from "../shared/lib/analytics";
import { currentSurface } from "../shared/lib/analyticsSurface";
import {
  checkPassword,
  isPasswordTooLong,
  type PasswordRule,
} from "../shared/lib/passwordRules";
import { hasSignedInBefore } from "../shared/lib/signedInBefore";
import { copy } from "../shared/lib/strings";
import { AuthError, useAuth } from "../shared/state/auth";
import { authCopy } from "./authCopy";

type Mode = "login" | "register" | "forgot";

/** Why the person is asked to sign in, when the caller knows it. */
export type AuthReason = "remind" | "play" | "friends";

type Props = {
  isOpen: boolean;
  onClose: () => void;
  /** Without it: sign-in for a browser that has signed in, else a new account. */
  initialMode?: Mode;
  reason?: AuthReason;
  /** What has just happened, above the sign-in fields: the window covers the page. */
  notice?: string;
};

type FieldErrors = { email?: string; password?: string; form?: string };
type Verification = { kind: "sent" | "unverified"; email: string };
type FocusTarget = { on: "email" | "password" | "form" };

const normalizeEmail = (value: string) => value.trim().toLowerCase();

// Deliberately loose: the server decides what an address is.
const emailProblem = (email: string) =>
  !email
    ? authCopy.emailEmpty
    : /^[^\s@]+@[^\s@]+$/.test(email)
      ? undefined
      : copy.auth.errorInvalidEmail;

/** The site's own words, beside the field the server spoke about. */
const serverErrors = (err: unknown): FieldErrors => {
  if (!(err instanceof AuthError)) return { form: copy.auth.errorGeneric };
  switch (err.code) {
    case "email_exists":
    case "email_taken":
      return { email: copy.auth.errorEmailExists };
    case "invalid_email":
      return { email: copy.auth.errorInvalidEmail };
    case "invalid_credentials":
      return { password: authCopy.wrongCredentials };
    case "weak_password":
    case "invalid_password":
      return { password: copy.auth.errorWeakPassword };
  }
  if (err.status === 429) return { form: copy.auth.errorTooManyRequests };
  if (err.status && err.status >= 500) {
    return { form: copy.auth.errorServiceUnavailable };
  }
  return { form: copy.auth.errorGeneric };
};

export function AuthModal({ isOpen, onClose, initialMode, reason, notice }: Props) {
  const { login, register } = useAuth();
  const { items, owner } = useGuestSaves();
  const id = useId();
  const [isMounted, setIsMounted] = useState(false);
  const [mode, setMode] = useState<Mode>(initialMode ?? "register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState<number>(0);
  const [forgotState, setForgotState] = useState<"idle" | "sending" | "sent">("idle");
  // An answer that arrives after the person left the form must not change it.
  const forgotRequest = useRef(0);
  const forgotLinkRef = useRef<HTMLButtonElement>(null);
  const forgotEmailRef = useRef<HTMLInputElement>(null);
  const forgotSentRef = useRef<HTMLParagraphElement>(null);
  const returnedFromForgot = useRef(false);
  // The form of a new account is counted once for one opening of the window.
  const signupCounted = useRef(false);
  // The same for sign-in, registration and the repeated letter.
  const authRequest = useRef(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const formErrorRef = useRef<HTMLParagraphElement>(null);
  const verifyTitleRef = useRef<HTMLHeadingElement>(null);

  /**
   * Leave whatever was on screen: its messages and late answers go with it.
   * A sign-in still under way stays so: a second one beside it could end with
   * the session of the first.
   */
  const reset = () => {
    authRequest.current += 1;
    forgotRequest.current += 1;
    setError(null);
    setErrors({});
    setFocusTarget(null);
    setVerification(null);
    setResendMessage(null);
    setResendCooldown(0);
    setIsResending(false);
    setForgotState("idle");
  };

  const countSignupOpened = useCallback(() => {
    if (signupCounted.current) return;
    signupCounted.current = true;
    track("signup_opened", currentSurface(true));
  }, []);

  useEffect(() => {
    if (!isOpen) {
      signupCounted.current = false;
      return;
    }
    const opening = initialMode ?? (hasSignedInBefore() ? "login" : "register");
    setMode(opening);
    if (opening === "register") countSignupOpened();
    setEmail("");
    setPassword("");
    setShowPassword(false);
    returnedFromForgot.current = false;
    reset();
  }, [isOpen, initialMode, countSignupOpened]);

  useEffect(() => {
    if (isOpen && isMounted) dialogRef.current?.focus();
  }, [isOpen, isMounted]);

  useEffect(() => {
    if (!focusTarget) return;
    const ref = { email: emailRef, password: passwordRef, form: formErrorRef };
    ref[focusTarget.on].current?.focus();
  }, [focusTarget]);

  // The submit button is gone once the panel about the letter replaces the form.
  useEffect(() => {
    if (verification) verifyTitleRef.current?.focus();
  }, [verification]);

  // Each step of the recovery removes the control that was just used.
  useEffect(() => {
    if (!isOpen || !isMounted) {
      return;
    }
    if (mode === "forgot") {
      if (forgotState === "sent") {
        forgotSentRef.current?.focus();
      } else if (forgotState === "idle") {
        forgotEmailRef.current?.focus();
      }
    } else if (mode === "login" && returnedFromForgot.current) {
      returnedFromForgot.current = false;
      forgotLinkRef.current?.focus();
    }
  }, [isOpen, isMounted, mode, forgotState]);

  useEffect(() => {
    setIsMounted(true);
    return () => {
      document.body.classList.remove("no-scroll");
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    document.body.classList.add("no-scroll");
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.classList.remove("no-scroll");
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  const queued = visibleGuestSaves(items, owner);
  const why =
    reason ??
    (!queued.length
      ? null
      : queued.every((item) => item.listTypes.every((list) => list === "follow"))
        ? "remind"
        : "save");
  const title =
    mode === "forgot"
      ? copy.auth.forgotTitle
      : why === "save"
        ? authCopy.saveReason(
            queued.length,
            queued.every((item) => item.mediaType === "movie"),
          )
        : why
          ? authCopy[`${why}Reason`]
          : authCopy.generalReason;

  const switchForgot = (next: "forgot" | "login") => {
    reset();
    returnedFromForgot.current = next === "login";
    setMode(next);
  };

  const switchMode = (next: "login" | "register") => {
    reset();
    setMode(next);
    if (next === "register") countSignupOpened();
  };

  const handleForgot = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedEmail = normalizeEmail(email);
    if (!trimmedEmail || forgotState === "sending") {
      return;
    }
    setError(null);
    setForgotState("sending");
    const request = ++forgotRequest.current;
    let failure: string;
    try {
      const response = await requestApi<{ code?: string }>({
        url: "/api/auth/password/forgot",
        method: "POST",
        headers: { "content-type": "application/json" },
        data: { email: trimmedEmail },
      });
      if (request !== forgotRequest.current) {
        return;
      }
      if (response.status === 202) {
        setForgotState("sent");
        return;
      }
      failure = passwordErrorMessage(response.status, response.payload);
    } catch {
      if (request !== forgotRequest.current) {
        return;
      }
      failure = copy.auth.errorGeneric;
    }
    setError(failure);
    setForgotState("idle");
  };

  const showErrors = (next: FieldErrors) => {
    setErrors(next);
    setFocusTarget({
      on: next.email ? "email" : next.password ? "password" : "form",
    });
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const trimmedEmail = normalizeEmail(email);
    const problems: FieldErrors = {
      email: emailProblem(trimmedEmail),
      // The rules are for a new password only: older ones must still sign in.
      password: !password
        ? authCopy.passwordEmpty
        : mode !== "register"
          ? undefined
          : isPasswordTooLong(password)
            ? copy.auth.errorPasswordTooLong
            : Object.values(checkPassword(password)).every(Boolean)
              ? undefined
              : authCopy.passwordUnmet,
    };
    if (problems.email || problems.password) {
      showErrors(problems);
      return;
    }

    setErrors({});
    setIsSubmitting(true);
    const request = ++authRequest.current;
    try {
      if (mode === "login") {
        await login(trimmedEmail, password);
        onClose();
      } else {
        const where = currentSurface(true);
        track("signup_submitted", where);
        const result = await register(trimmedEmail, password);
        // Before the check for a left form: the account exists either way.
        track("signup_completed", where);
        if (result.status !== "verification_required") {
          onClose();
        } else if (request === authRequest.current) {
          setVerification({ kind: "sent", email: trimmedEmail });
        }
      }
    } catch (err) {
      if (request !== authRequest.current) return;
      if (err instanceof AuthError && err.code === "email_not_verified") {
        setVerification({ kind: "unverified", email: trimmedEmail });
        return;
      }
      showErrors(serverErrors(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    if (!resendCooldown) {
      return;
    }
    const id = window.setInterval(() => {
      setResendCooldown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendCooldown]);

  const handleResend = async () => {
    if (!verification || isResending || resendCooldown > 0) {
      return;
    }
    setIsResending(true);
    setResendMessage(null);
    setError(null);
    const request = authRequest.current;
    try {
      const response = await requestApi<{
        status?: string;
        details?: { retryAfterSeconds?: number };
      }>({
        url: "/api/auth/verify/resend",
        method: "POST",
        headers: { "content-type": "application/json" },
        data: { email: verification.email },
      });
      if (request !== authRequest.current) return;
      if (response.status === 429) {
        const retryAfter = Number(response.payload?.details?.retryAfterSeconds || 0);
        setResendCooldown(retryAfter > 0 ? retryAfter : 60);
        setResendMessage(authCopy.resendTooSoon);
      } else if (!response.ok) {
        setError(
          response.status >= 500
            ? copy.auth.errorServiceUnavailable
            : copy.auth.errorGeneric,
        );
      } else if (response.payload?.status === "already_verified") {
        setResendMessage(copy.auth.verifyAlreadyVerified);
      } else {
        setResendCooldown(60);
        setResendMessage(copy.auth.verifyResent);
      }
    } catch {
      if (request === authRequest.current) setError(copy.auth.errorGeneric);
    } finally {
      if (request === authRequest.current) setIsResending(false);
    }
  };

  if (!isOpen || !isMounted) {
    return null;
  }

  const emailId = `${id}email`;
  const passwordId = `${id}password`;
  const rulesId = `${id}rules`;
  const checks = checkPassword(password);

  return (
    <>
      {createPortal(
        <div className="auth-modal">
          <button type="button" className="auth-overlay" onClick={onClose} aria-hidden />
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="auth-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-title"
          >
            <aside className="auth-brand-panel">
              <span className="auth-brand-mark">DD</span>
              <div>
                <p className="eyebrow">Твої прем’єри</p>
                <h2>Не пропускай те, що хочеш подивитися.</h2>
                <p>
                  Зберігай фільми й серіали, отримуй дати нових релізів і веди
                  власну бібліотеку в одному місці.
                </p>
              </div>
              <div className="auth-brand-points">
                <span>Дати релізів</span>
                <span>Персональні списки</span>
                <span>Сповіщення</span>
              </div>
            </aside>

            <div className="auth-panel">
              <div className="auth-header">
                <div>
                  <p className="eyebrow">Обліковий запис</p>
                  <h2 id="auth-title">{title}</h2>
                </div>
                <button
                  type="button"
                  className="auth-close"
                  onClick={onClose}
                  aria-label={copy.auth.closeLabel}
                >
                  ✕
                </button>
              </div>
              {mode === "forgot" ? (
                forgotState === "sent" ? (
                  <div className="auth-verify">
                    <span className="auth-verify-icon" aria-hidden="true">✓</span>
                    <p ref={forgotSentRef} tabIndex={-1} role="status">
                      {copy.auth.forgotSent}
                    </p>
                    <button
                      type="button"
                      className="auth-secondary"
                      onClick={() => switchForgot("login")}
                    >
                      {copy.auth.forgotBack}
                    </button>
                  </div>
                ) : (
                  <form className="auth-form" onSubmit={handleForgot}>
                    <p className="auth-forgot-text">{copy.auth.forgotText}</p>
                    <label>
                      <span>{copy.auth.emailLabel}</span>
                      <input
                        ref={forgotEmailRef}
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        placeholder={copy.auth.emailPlaceholder}
                        autoComplete="email"
                        required
                      />
                    </label>
                    {error && <p className="auth-error" role="alert">{error}</p>}
                    <button
                      type="submit"
                      className="auth-submit"
                      disabled={forgotState === "sending"}
                    >
                      {forgotState === "sending" ? copy.auth.loading : copy.auth.forgotSubmit}
                    </button>
                    <button
                      type="button"
                      className="auth-link"
                      onClick={() => switchForgot("login")}
                    >
                      {copy.auth.forgotBack}
                    </button>
                  </form>
                )
              ) : (
                <>
                  <div className="auth-tabs">
                    <button
                      type="button"
                      className={mode === "login" ? "active" : ""}
                      aria-pressed={mode === "login"}
                      onClick={() => switchMode("login")}
                      disabled={isSubmitting}
                    >
                      {copy.auth.loginTitle}
                    </button>
                    <button
                      type="button"
                      className={mode === "register" ? "active" : ""}
                      aria-pressed={mode === "register"}
                      onClick={() => switchMode("register")}
                      disabled={isSubmitting}
                    >
                      {copy.auth.submitRegister}
                    </button>
                  </div>
                  {verification ? (
                    <div className="auth-verify">
                      <span className="auth-verify-icon" aria-hidden="true">
                        {verification.kind === "sent" ? "✓" : "!"}
                      </span>
                      <h3 ref={verifyTitleRef} tabIndex={-1}>
                        {verification.kind === "sent"
                          ? copy.auth.verifyTitle
                          : copy.auth.verifyLinkTitle}
                      </h3>
                      <p>
                        {verification.kind === "sent"
                          ? authCopy.sentTo
                          : authCopy.unverifiedBefore}{" "}
                        <strong className="auth-address">{verification.email}</strong>
                        {verification.kind === "sent"
                          ? `. ${authCopy.sentNext}`
                          : ` ${authCopy.unverifiedAfter} ${authCopy.unverifiedNext}`}
                      </p>
                      <span className="auth-verify-hint">{copy.auth.verifyHint}</span>
                      <span className="auth-verify-hint" role="status">
                        {resendMessage}
                      </span>
                      {error && <p className="auth-error" role="alert">{error}</p>}
                      <div className="auth-verify-actions">
                        <button
                          type="button"
                          className="auth-submit"
                          onClick={handleResend}
                          // Not `disabled`: that would drop the keyboard focus.
                          aria-disabled={isResending || resendCooldown > 0}
                        >
                          {isResending
                            ? copy.auth.loading
                            : resendCooldown > 0
                            ? copy.auth.verifyResendCooldown(resendCooldown)
                            : copy.auth.verifyResend}
                        </button>
                        <button
                          type="button"
                          className="auth-secondary"
                          onClick={() => {
                            switchMode("login");
                            setFocusTarget({ on: "email" });
                          }}
                        >
                          {copy.auth.verifyBackLogin}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form className="auth-form" onSubmit={handleSubmit} noValidate>
                      {notice && mode === "login" && (
                        <p className="auth-notice" role="status">{notice}</p>
                      )}
                      <div className="auth-field">
                        <label htmlFor={emailId}>{copy.auth.emailLabel}</label>
                        <input
                          ref={emailRef}
                          id={emailId}
                          name="email"
                          type="email"
                          value={email}
                          onChange={(event) => {
                            setEmail(event.target.value);
                            setErrors((current) => ({ ...current, email: undefined }));
                          }}
                          placeholder={copy.auth.emailPlaceholder}
                          autoComplete="email"
                          aria-invalid={Boolean(errors.email)}
                          aria-describedby={errors.email ? `${emailId}-error` : undefined}
                          required
                        />
                        {errors.email && (
                          <p className="auth-error" id={`${emailId}-error`} role="alert">
                            {errors.email}
                          </p>
                        )}
                      </div>
                      <div className="auth-field">
                        <label htmlFor={passwordId}>{copy.auth.passwordLabel}</label>
                        <div className="auth-password-field">
                          <input
                            ref={passwordRef}
                            id={passwordId}
                            name="password"
                            type={showPassword ? "text" : "password"}
                            value={password}
                            onChange={(event) => {
                              setPassword(event.target.value);
                              setErrors((current) => ({ ...current, password: undefined }));
                            }}
                            placeholder={copy.auth.passwordPlaceholder}
                            autoComplete={mode === "login" ? "current-password" : "new-password"}
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-invalid={Boolean(errors.password)}
                            aria-describedby={
                              [
                                errors.password && `${passwordId}-error`,
                                mode === "register" && rulesId,
                              ]
                                .filter(Boolean)
                                .join(" ") || undefined
                            }
                            required
                          />
                          <button
                            type="button"
                            className="auth-password-toggle"
                            onClick={() => setShowPassword((value) => !value)}
                            aria-label={
                              showPassword ? copy.auth.hidePassword : copy.auth.showPassword
                            }
                          >
                            {showPassword ? authCopy.hide : authCopy.show}
                          </button>
                        </div>
                        {errors.password && (
                          <p className="auth-error" id={`${passwordId}-error`} role="alert">
                            {errors.password}
                          </p>
                        )}
                      </div>
                      {mode === "login" && (
                        <button
                          ref={forgotLinkRef}
                          type="button"
                          className="auth-link"
                          onClick={() => switchForgot("forgot")}
                          disabled={isSubmitting}
                        >
                          {authCopy.forgotLink}
                        </button>
                      )}
                      {mode === "register" && (
                        <div className="auth-helper" id={rulesId}>
                          <strong>{copy.auth.helperTitle}</strong>
                          <ul>
                            {(Object.keys(authCopy.rules) as PasswordRule[]).map((rule) => (
                              <li key={rule} className={checks[rule] ? "met" : undefined}>
                                <span aria-hidden="true">{checks[rule] ? "✓" : "○"}</span>
                                <span>
                                  {authCopy.rules[rule]}
                                  <span className="visually-hidden">
                                    {`: ${checks[rule] ? authCopy.ruleMet : authCopy.ruleUnmet}`}
                                  </span>
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {errors.form && (
                        <p ref={formErrorRef} tabIndex={-1} className="auth-error" role="alert">
                          {errors.form}
                        </p>
                      )}
                      <button type="submit" className="auth-submit" disabled={isSubmitting}>
                        {isSubmitting
                          ? copy.auth.loading
                          : mode === "login"
                            ? copy.auth.submitLogin
                            : copy.auth.submitRegister}
                      </button>
                      {/* A new tab keeps what has been typed. */}
                      <nav className="auth-legal" aria-label={authCopy.legalLabel}>
                        <Link href="/terms" target="_blank" rel="noopener">
                          {authCopy.terms}
                        </Link>
                        <Link href="/privacy" target="_blank" rel="noopener">
                          {authCopy.privacy}
                        </Link>
                      </nav>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
