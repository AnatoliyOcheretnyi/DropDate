"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { passwordErrorMessage } from "../shared/api/passwordErrors";
import { requestApi } from "../shared/api/http";
import { copy } from "../shared/lib/strings";
import { AuthError, useAuth } from "../shared/state/auth";

type Mode = "login" | "register" | "forgot";

type Props = {
  isOpen: boolean;
  onClose: () => void;
  initialMode?: Mode;
};

const normalizeEmail = (value: string) => value.trim().toLowerCase();

const friendlyAuthMessage = (err: unknown): string => {
  if (err instanceof AuthError) {
    switch (err.code) {
      case "invalid_credentials":
        return copy.auth.errorInvalidCredentials;
      case "email_exists":
      case "email_taken":
        return copy.auth.errorEmailExists;
      case "weak_password":
      case "invalid_password":
        return copy.auth.errorWeakPassword;
    }
    // Service down, wrong server on the port, or any unmapped 5xx → keep it generic
    // instead of leaking raw backend/proxy text to the user.
    if (err.status && err.status >= 500) {
      return copy.auth.errorServiceUnavailable;
    }
    if (err.message) {
      return err.message;
    }
  }
  return err instanceof Error && err.message ? err.message : copy.auth.errorGeneric;
};

export function AuthModal({ isOpen, onClose, initialMode = "login" }: Props) {
  const { login, register } = useAuth();
  const [isMounted, setIsMounted] = useState(false);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verificationMessage, setVerificationMessage] = useState<string | null>(null);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState<number>(0);
  const [forgotState, setForgotState] = useState<"idle" | "sending" | "sent">("idle");
  // An answer that arrives after the person left the form must not change it.
  const forgotRequest = useRef(0);
  const forgotLinkRef = useRef<HTMLButtonElement>(null);
  const forgotEmailRef = useRef<HTMLInputElement>(null);
  const forgotSentRef = useRef<HTMLParagraphElement>(null);
  const returnedFromForgot = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setMode(initialMode);
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setError(null);
    setVerificationMessage(null);
    setResendMessage(null);
    setResendCooldown(0);
    forgotRequest.current += 1;
    returnedFromForgot.current = false;
    setForgotState("idle");
  }, [isOpen, initialMode]);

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

  const submitLabel = useMemo(
    () => (mode === "login" ? copy.auth.submitLogin : copy.auth.submitRegister),
    [mode]
  );

  const title =
    mode === "forgot"
      ? copy.auth.forgotTitle
      : mode === "login"
        ? copy.auth.loginTitle
        : copy.auth.registerTitle;

  const switchForgot = (next: "forgot" | "login") => {
    forgotRequest.current += 1;
    returnedFromForgot.current = next === "login";
    setForgotState("idle");
    setError(null);
    setMode(next);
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

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setVerificationMessage(null);
    setResendMessage(null);

    const trimmedEmail = normalizeEmail(email);
    if (!trimmedEmail || !password) {
      return;
    }

    if (mode === "register" && password !== confirmPassword) {
      setError(copy.auth.errorPasswordMismatch);
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === "login") {
        await login(trimmedEmail, password);
        onClose();
      } else {
        const result = await register(trimmedEmail, password);
        if (result.status === "verification_required") {
          setVerificationMessage(result.message || copy.auth.verifyText);
          setResendMessage(null);
          return;
        }
        onClose();
      }
    } catch (err) {
      if (err instanceof AuthError && err.code === "email_not_verified") {
        setVerificationMessage(copy.auth.verifyText);
        setResendMessage(null);
        return;
      }
      setError(friendlyAuthMessage(err));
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
    if (isResending || resendCooldown > 0) {
      return;
    }
    const trimmedEmail = normalizeEmail(email);
    if (!trimmedEmail) {
      setError(copy.auth.errorGeneric);
      return;
    }
    setIsResending(true);
    setResendMessage(null);
    try {
      const response = await requestApi<{
        status?: string;
        message?: string;
        details?: { retryAfterSeconds?: number };
      }>({
        url: "/api/auth/verify/resend",
        method: "POST",
        headers: { "content-type": "application/json" },
        data: { email: trimmedEmail },
      });
      if (response.status === 429) {
        const retryAfter = Number(response.payload?.details?.retryAfterSeconds || 0);
        const cooldown = retryAfter > 0 ? retryAfter : 60;
        setResendCooldown(cooldown);
        setResendMessage(copy.auth.verifyResendCooldown(cooldown));
        return;
      }
      if (response.payload?.status === "already_verified") {
        setResendMessage(copy.auth.verifyAlreadyVerified);
        return;
      }
      if (!response.ok) {
        setError(response.payload?.message || copy.auth.errorGeneric);
        return;
      }
      setResendCooldown(60);
      setResendMessage(copy.auth.verifyResent);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.auth.errorGeneric);
    } finally {
      setIsResending(false);
    }
  };

  if (!isOpen || !isMounted) {
    return null;
  }

  return (
    <>
      {createPortal(
        <div className="auth-modal">
          <button type="button" className="auth-overlay" onClick={onClose} aria-hidden />
          <div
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
                      onClick={() => setMode("login")}
                    >
                      {copy.auth.loginTitle}
                    </button>
                    <button
                      type="button"
                      className={mode === "register" ? "active" : ""}
                      onClick={() => setMode("register")}
                    >
                      {copy.auth.registerTitle}
                    </button>
                  </div>
                  {verificationMessage ? (
                    <div className="auth-verify">
                      <span className="auth-verify-icon" aria-hidden="true">✓</span>
                      <h3>{copy.auth.verifyTitle}</h3>
                      <p>{verificationMessage}</p>
                      <span className="auth-verify-hint">{copy.auth.verifyHint}</span>
                      {resendMessage ? <span className="auth-verify-hint">{resendMessage}</span> : null}
                      <div className="auth-verify-actions">
                        <button
                          type="button"
                          className="auth-submit"
                          onClick={handleResend}
                          disabled={isResending || resendCooldown > 0}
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
                          onClick={() => setMode("login")}
                        >
                          {copy.auth.verifyBackLogin}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <form className="auth-form" onSubmit={handleSubmit}>
                      <label>
                        <span>{copy.auth.emailLabel}</span>
                        <input
                          type="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          placeholder={copy.auth.emailPlaceholder}
                          autoComplete="email"
                          required
                        />
                      </label>
                      <label>
                        <span>{copy.auth.passwordLabel}</span>
                        <div className="auth-password-field">
                          <input
                            type={showPassword ? "text" : "password"}
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            placeholder={copy.auth.passwordPlaceholder}
                            autoComplete={mode === "login" ? "current-password" : "new-password"}
                            required
                          />
                          <button
                            type="button"
                            className="auth-password-toggle"
                            onClick={() => setShowPassword((value) => !value)}
                            aria-pressed={showPassword}
                            aria-label={
                              showPassword ? copy.auth.hidePassword : copy.auth.showPassword
                            }
                          >
                            {showPassword ? copy.auth.hidePassword : copy.auth.showPassword}
                          </button>
                        </div>
                      </label>
                      {mode === "login" && (
                        <button
                          ref={forgotLinkRef}
                          type="button"
                          className="auth-link"
                          onClick={() => switchForgot("forgot")}
                          disabled={isSubmitting}
                        >
                          {copy.auth.forgotLink}
                        </button>
                      )}
                      {mode === "register" && (
                        <label>
                          <span>{copy.auth.confirmPasswordLabel}</span>
                          <input
                            type={showPassword ? "text" : "password"}
                            value={confirmPassword}
                            onChange={(event) => setConfirmPassword(event.target.value)}
                            placeholder={copy.auth.confirmPasswordPlaceholder}
                            autoComplete="new-password"
                            required
                          />
                        </label>
                      )}
                      {mode === "register" && (
                        <p className="auth-helper">
                          <strong>{copy.auth.helperTitle}</strong>
                          <span>{copy.auth.helperText}</span>
                        </p>
                      )}
                      {error && <p className="auth-error" role="alert">{error}</p>}
                      <button type="submit" className="auth-submit" disabled={isSubmitting}>
                        {isSubmitting ? copy.auth.loading : submitLabel}
                      </button>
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
