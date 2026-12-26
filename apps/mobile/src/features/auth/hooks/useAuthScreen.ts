import { useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { useRouter } from "expo-router";

import { useAuth, type AuthResult } from "../store/authStore";
import { copy } from "../../../shared/strings";

// The server's error text is English and is never shown.
function forgotMessage(result: AuthResult) {
  if (result.status !== "error") return copy.auth.forgotSent;
  if (result.code === "invalid_email") return copy.auth.errorInvalidEmail;
  if (result.httpStatus === 429) return copy.auth.errorTooManyRequests;
  if (result.httpStatus && result.httpStatus >= 500)
    return copy.auth.errorServiceUnavailable;
  return copy.auth.errorGeneric;
}

export function useAuthScreen() {
  const router = useRouter();
  const { login, register, requestPasswordReset, isLoading } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  // State alone lets a second tap through before the next render.
  const resetInFlight = useRef(false);

  const title =
    mode === "login" ? copy.auth.loginTitle : copy.auth.registerTitle;
  const submitLabel =
    mode === "login" ? copy.auth.submitLogin : copy.auth.submitRegister;

  const canSubmit = useMemo(() => {
    if (!email.trim() || !password.trim()) return false;
    if (mode === "register" && password !== confirm) return false;
    return true;
  }, [confirm, email, mode, password]);

  const handleSubmit = async () => {
    if (!canSubmit || busy || resetInFlight.current) return;
    setMessage(null);
    setBusy(true);
    const action = mode === "login" ? login : register;
    const result = await action(email.trim(), password.trim());
    setBusy(false);

    if (result.status === "ok") {
      router.replace("/(tabs)");
      return;
    }
    if (result.status === "verification_required") {
      setMessage(copy.auth.verifyText);
      return;
    }
    if (result.status === "email_not_verified") {
      setMessage(copy.auth.verifyErrorExpired);
      return;
    }
    if (result.status === "error") {
      setMessage(result.message || copy.auth.errorGeneric);
    }
  };

  // The live region is Android only; VoiceOver needs the announcement.
  const showResetMessage = (text: string) => {
    setMessage(text);
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
  };

  const handleForgotPassword = async () => {
    if (busy || resetInFlight.current) return;
    const address = email.trim();
    if (!address) {
      showResetMessage(copy.auth.errorInvalidEmail);
      return;
    }
    resetInFlight.current = true;
    setMessage(null);
    setResetBusy(true);
    const result = await requestPasswordReset(address);
    resetInFlight.current = false;
    setResetBusy(false);
    showResetMessage(forgotMessage(result));
  };

  const toggleMode = () =>
    setMode((current) => (current === "login" ? "register" : "login"));

  return {
    mode,
    setMode,
    email,
    setEmail,
    password,
    setPassword,
    confirm,
    setConfirm,
    message,
    busy,
    resetBusy,
    isLoading,
    title,
    submitLabel,
    canSubmit,
    handleSubmit,
    handleForgotPassword,
    toggleMode,
  };
}
