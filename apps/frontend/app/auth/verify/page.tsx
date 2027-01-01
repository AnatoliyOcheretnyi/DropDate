"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { requestApi } from "../../../src/shared/api/http";
import { useAuth } from "../../../src/shared/state/auth";
import { AuthModal } from "../../../src/widgets/AuthModal";
import { authCopy } from "../../../src/widgets/authCopy";
import { copy } from "../../../src/shared/lib/strings";

type VerifyState = "idle" | "loading" | "success" | "error";

function VerifyEmailClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const [state, setState] = useState<VerifyState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const hasRun = useRef(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const signInRef = useRef<HTMLButtonElement>(null);
  const [askedToSignIn, setAskedToSignIn] = useState(false);
  const { user } = useAuth();

  const openSignIn = useCallback(() => {
    setAskedToSignIn(true);
    setIsAuthOpen(true);
  }, []);

  // Confirming does not sign in. Once the person has, show them their list. A
  // session that was there before must not hide what became of the link.
  useEffect(() => {
    if (user && askedToSignIn) router.replace("/saved");
  }, [user, askedToSignIn, router]);

  const resolveErrorMessage = useCallback((payload: any) => {
    switch (payload?.code) {
      case "token_not_found":
      case "invalid_token":
        return copy.auth.verifyErrorInvalid;
      case "token_used":
        return copy.auth.verifyErrorUsed;
      case "token_expired":
        return copy.auth.verifyErrorExpired;
      default:
        return authCopy.verifyUnavailable;
    }
  }, []);

  const runVerification = useCallback(async () => {
    if (hasRun.current) {
      return;
    }
    hasRun.current = true;
    if (!token) {
      setState("error");
      setMessage(copy.auth.verifyErrorText);
      return;
    }
    setState("loading");
    try {
      const response = await requestApi<{ code?: string }>({
        url: "/api/auth/verify",
        wake: "once",
        method: "GET",
        params: { token },
      });
      if (!response.ok) {
        setState("error");
        setMessage(resolveErrorMessage(response.payload));
        return;
      }
      setState("success");
      setMessage(authCopy.verifiedText);
      openSignIn();
    } catch {
      setState("error");
      setMessage(authCopy.verifyUnavailable);
    }
  }, [openSignIn, resolveErrorMessage, token]);

  useEffect(() => {
    if (!token) {
      setState("error");
      setMessage(copy.auth.verifyErrorText);
      return;
    }
    runVerification();
  }, [runVerification, token]);

  return (
    <div className="verify-page">
      <div className="verify-card">
        <h1>
          {state === "success"
            ? copy.auth.verifySuccessTitle
            : state === "error"
            ? copy.auth.verifyErrorTitle
            : state === "loading"
            ? copy.auth.verifyProcessingTitle
            : copy.auth.verifyLinkTitle}
        </h1>
        <p>
          {message ||
            (state === "loading"
              ? copy.auth.verifyProcessingText
              : state === "idle"
              ? copy.auth.verifyLinkText
              : copy.auth.verifyText)}
        </p>
        {state === "loading" ? (
          <div className="verify-loader" aria-hidden="true" />
        ) : null}
        <div className="verify-actions">
          {state === "error" ? (
            <button
              type="button"
              className="auth-secondary"
              onClick={() => {
                hasRun.current = false;
                runVerification();
              }}
            >
              {copy.auth.verifyRetry}
            </button>
          ) : null}
          <Link href="/" className="auth-secondary">
            {copy.auth.verifyBackHome}
          </Link>
          {state !== "loading" ? (
            <button
              ref={signInRef}
              type="button"
              className="auth-submit"
              onClick={openSignIn}
            >
              {state === "success" ? copy.auth.signIn : copy.auth.verifyBackLogin}
            </button>
          ) : null}
        </div>
      </div>
      <AuthModal
        isOpen={isAuthOpen}
        initialMode="login"
        notice={state === "success" ? authCopy.verifiedNotice : undefined}
        onClose={() => {
          setIsAuthOpen(false);
          signInRef.current?.focus();
        }}
      />
    </div>
  );
}

function VerifyEmailFallback() {
  return (
    <div className="verify-page">
      <div className="verify-card">
        <h1>{copy.auth.verifyProcessingTitle}</h1>
        <p>{copy.auth.verifyProcessingText}</p>
        <div className="verify-loader" aria-hidden="true" />
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<VerifyEmailFallback />}>
      <VerifyEmailClient />
    </Suspense>
  );
}
