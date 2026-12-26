"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { requestApi } from "../../../src/shared/api/http";
import { passwordErrorMessage } from "../../../src/shared/api/passwordErrors";
import { copy } from "../../../src/shared/lib/strings";
import { useAuth } from "../../../src/shared/state/auth";
import { AuthModal } from "../../../src/widgets/AuthModal";

const CLEAN_PATH = "/auth/reset";

export function ResetPasswordScreen() {
  const { user, refresh } = useAuth();
  // null: the address has not been read yet. "": there is no usable link.
  const [token, setToken] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDone, setIsDone] = useState(false);
  const [isSessionChecked, setIsSessionChecked] = useState(false);
  const [modal, setModal] = useState<"login" | "forgot" | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const homeRef = useRef<HTMLAnchorElement>(null);
  const wasModalOpen = useRef(false);

  useEffect(() => {
    // Read once: the second StrictMode run already sees a clean address.
    if (tokenRef.current === null) {
      const hash = window.location.hash;
      tokenRef.current = new URLSearchParams(hash.slice(1)).get("token") ?? "";
      if (hash) {
        // The router may not have patched history yet, so keep its state.
        window.history.replaceState(window.history.state, "", CLEAN_PATH);
      }
    }
    setToken(tokenRef.current);

    // Another link pasted into this tab changes only the fragment.
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);
    return () => window.removeEventListener("hashchange", reload);
  }, []);

  useEffect(() => {
    // By now the router has patched history and learns the clean address too;
    // without this it can write the token back.
    if (token) window.history.replaceState(null, "", CLEAN_PATH);
  }, [token]);

  const isInvalid = token === "";
  const showSignIn = !(isSessionChecked && user);

  // The form is gone: move focus to what replaced it.
  useEffect(() => {
    if (isDone) actionRef.current?.focus();
    else if (isInvalid) messageRef.current?.focus();
  }, [isDone, isInvalid]);

  useEffect(() => {
    if (modal) {
      wasModalOpen.current = true;
    } else if (wasModalOpen.current) {
      wasModalOpen.current = false;
      (actionRef.current ?? homeRef.current)?.focus();
    }
  }, [modal]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || isSending) return;
    if (password !== confirmPassword) {
      setError(copy.auth.errorPasswordMismatch);
      return;
    }
    setError(null);
    setIsSending(true);
    try {
      const response = await requestApi<{
        status?: string;
        code?: string;
        details?: { missing?: unknown };
      }>({
        url: "/api/auth/password/reset",
        method: "POST",
        headers: { "content-type": "application/json" },
        data: { token, password },
      });
      if (response.status === 200 && response.payload?.status === "reset") {
        tokenRef.current = "";
        setPassword("");
        setConfirmPassword("");
        setIsDone(true);
        setToken(null);
        // Every session is revoked now; a failure here changes nothing.
        refresh()
          .then(() => setIsSessionChecked(true))
          .catch(() => undefined);
        return;
      }
      if (response.payload?.code === "invalid_token") {
        tokenRef.current = "";
        setToken("");
        return;
      }
      setError(passwordErrorMessage(response.status, response.payload));
      passwordRef.current?.focus();
    } catch {
      setError(copy.auth.errorGeneric);
      passwordRef.current?.focus();
    } finally {
      setIsSending(false);
    }
  };

  const passwordType = showPassword ? "text" : "password";

  return (
    <main className="verify-page">
      <div className="verify-card reset-card">
        <h1>{isDone ? copy.auth.resetSuccessTitle : copy.auth.resetTitle}</h1>

        {isDone ? (
          <p id="reset-done">{copy.auth.resetSuccessText}</p>
        ) : isInvalid ? (
          <p ref={messageRef} tabIndex={-1}>
            {copy.auth.resetInvalidLink}
          </p>
        ) : token === null ? (
          <div className="verify-loader" role="status" aria-label={copy.auth.loading} />
        ) : (
          <>
            <p>{copy.auth.resetText}</p>
            <form className="auth-form" onSubmit={handleSubmit}>
              <div className="auth-field">
                <label htmlFor="reset-password">{copy.auth.newPasswordLabel}</label>
                <div className="auth-password-field">
                  <input
                    id="reset-password"
                    ref={passwordRef}
                    type={passwordType}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="new-password"
                    aria-describedby="reset-password-rules"
                    required
                  />
                  <button
                    type="button"
                    className="auth-password-toggle"
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? copy.auth.hidePassword : copy.auth.showPassword}
                  </button>
                </div>
              </div>
              <label>
                <span>{copy.auth.confirmPasswordLabel}</span>
                <input
                  type={passwordType}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  required
                />
              </label>
              <p className="auth-helper" id="reset-password-rules">
                <strong>{copy.auth.helperTitle}</strong>
                <span>{copy.auth.helperText}</span>
              </p>
              {error && <p className="auth-error" role="alert">{error}</p>}
              <button type="submit" className="auth-submit" disabled={isSending}>
                {isSending ? copy.auth.loading : copy.auth.resetSubmit}
              </button>
            </form>
          </>
        )}

        <div className="verify-actions">
          <Link ref={homeRef} href="/" className="auth-secondary">
            {copy.auth.verifyBackHome}
          </Link>
          {isDone && showSignIn ? (
            <button
              ref={actionRef}
              type="button"
              className="auth-submit"
              aria-describedby="reset-done"
              onClick={() => setModal("login")}
            >
              {copy.auth.signIn}
            </button>
          ) : null}
          {isInvalid && !isDone ? (
            <button
              ref={actionRef}
              type="button"
              className="auth-submit"
              onClick={() => setModal("forgot")}
            >
              {copy.auth.forgotTitle}
            </button>
          ) : null}
        </div>
      </div>
      <AuthModal
        isOpen={modal !== null}
        initialMode={modal ?? "login"}
        onClose={() => setModal(null)}
      />
    </main>
  );
}
