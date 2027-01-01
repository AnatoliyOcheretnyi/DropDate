"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { webApi } from "../api/http";
import { backendFetch, type WakePolicy } from "../api/backendFetch";
import { markSignedIn } from "../lib/signedInBefore";
import { isNotSent, useWakeStore } from "./backendWake";
import { clearOfflineList, setOfflineOwner } from "../lib/offlineList";

type AuthUser = {
  id: string;
  email: string;
  username: string;
  isSuperuser: boolean;
};

type AuthResult = {
  accessToken: string;
  expiresAt: string;
  user: AuthUser;
};

class AuthError extends Error {
  code?: string;
  status?: number;

  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = "AuthError";
    this.code = code;
    this.status = status;
  }
}

// Why a failed refresh may be sent again without running it twice. null: the
// server may have run it, and it revokes a refresh token on first use.
type RetrySafe = "offline" | "limit" | "throttled" | null;

class AuthTransientError extends Error {
  retrySafe: RetrySafe;

  constructor(message: string, retrySafe: RetrySafe = null) {
    super(message);
    this.name = "AuthTransientError";
    this.retrySafe = retrySafe;
  }
}

type AuthStore = {
  user: AuthUser | null;
  accessToken: string | null;
  isLoading: boolean;
  isVerifyRoute: boolean;
  /** The last sign-out was not confirmed, so the session is still open. */
  logoutFailed: boolean;
  setVerifyRoute: (value: boolean) => void;
  boot: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
  ) => Promise<{
    status: "ok" | "verification_required";
    message?: string;
  }>;
  /** False when the sign-out was not confirmed and nothing was cleared. */
  logout: () => Promise<boolean>;
  refresh: () => Promise<void>;
  updateUsername: (username: string) => Promise<void>;
};

type AuthPayload = Partial<AuthResult> & {
  status?: string;
  message?: string;
  error?: string;
  code?: string;
};

const getAuthMessage = (payload: AuthPayload | null, fallback: string) =>
  payload?.message || payload?.error || fallback;

const toAuthResult = (payload: AuthPayload | null): AuthResult | null => {
  if (
    !payload ||
    typeof payload.accessToken !== "string" ||
    !payload.user ||
    typeof payload.user.id !== "string" ||
    typeof payload.user.email !== "string"
  ) {
    return null;
  }
  return {
    accessToken: payload.accessToken,
    expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : "",
    user: {
      id: payload.user.id,
      email: payload.user.email,
      username:
        typeof payload.user.username === "string" ? payload.user.username : "",
      isSuperuser: payload.user.isSuperuser === true,
    },
  };
};

let refreshInFlight: Promise<void> | null = null;
let logoutInFlight: Promise<boolean> | null = null;
let sessionGeneration = 0;
let cancelRecovery: (() => void) | null = null;

/** Refresh once more when there is new proof that it can get through. */
function recoverSessionLater(generation: number) {
  cancelRecovery?.();
  const run = () => {
    cancel();
    const state = useAuthStore.getState();
    if (
      generation !== sessionGeneration ||
      state.user ||
      state.isVerifyRoute
    ) {
      return;
    }
    state.refresh().catch((error) => {
      if (error instanceof AuthTransientError && error.retrySafe) {
        recoverSessionLater(generation);
      }
    });
  };
  const unsubscribe = useWakeStore.subscribe((next, previous) => {
    if (next.lastContact !== previous.lastContact) run();
  });
  window.addEventListener("online", run);
  const cancel = () => {
    unsubscribe();
    window.removeEventListener("online", run);
    cancelRecovery = null;
  };
  cancelRecovery = cancel;
}

const useAuthStore = create<AuthStore>((set, get) => ({
  user: null,
  accessToken: null,
  isLoading: true,
  isVerifyRoute: false,
  logoutFailed: false,
  setVerifyRoute: (value) => {
    set({ isVerifyRoute: value });
  },
  boot: async () => {
    set({ isLoading: true });
    cancelRecovery?.();
    const generation = sessionGeneration;
    if (get().isVerifyRoute) {
      set({ isLoading: false });
      return;
    }

    const maxAttempts = 4;
    const baseDelay = 600;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        await get().refresh();
        break;
      } catch (error) {
        if (!(error instanceof AuthTransientError) || !error.retrySafe) {
          break;
        }
        // "limit": the server has not answered for minutes, so do not insist.
        if (error.retrySafe === "limit" || attempt === maxAttempts - 1) {
          recoverSessionLater(generation);
          break;
        }
        await new Promise((resolve) =>
          window.setTimeout(resolve, baseDelay * 2 ** attempt),
        );
      }
    }

    set({ isLoading: false });
  },
  login: async (email: string, password: string) => {
    sessionGeneration += 1;
    const response = await webApi.post<AuthPayload>(
      "/api/auth/login",
      { email, password },
      {
        headers: { "content-type": "application/json" },
        validateStatus: () => true,
      },
    );

    if (response.status < 200 || response.status >= 300) {
      throw new AuthError(
        getAuthMessage(response.data, "Auth request failed"),
        response.data?.code,
        response.status,
      );
    }

    const result = toAuthResult(response.data);
    if (!result) {
      throw new AuthError("Auth request failed", undefined, response.status);
    }

    markSignedIn();
    setOfflineOwner(result.user.id);
    set({ user: result.user, accessToken: result.accessToken });
  },
  register: async (email: string, password: string) => {
    sessionGeneration += 1;
    const response = await webApi.post<AuthPayload>(
      "/api/auth/register",
      { email, password },
      {
        headers: { "content-type": "application/json" },
        validateStatus: () => true,
      },
    );

    if (
      response.status === 202 &&
      response.data?.status === "verification_required"
    ) {
      return {
        status: "verification_required" as const,
        message:
          typeof response.data?.message === "string"
            ? response.data.message
            : undefined,
      };
    }

    if (response.status < 200 || response.status >= 300) {
      throw new AuthError(
        getAuthMessage(response.data, "Auth request failed"),
        response.data?.code,
        response.status,
      );
    }

    const result = toAuthResult(response.data);
    if (!result) {
      throw new AuthError("Auth request failed", undefined, response.status);
    }

    markSignedIn();
    setOfflineOwner(result.user.id);
    set({ user: result.user, accessToken: result.accessToken });
    return { status: "ok" as const };
  },
  logout: () => {
    if (logoutInFlight) return logoutInFlight;
    sessionGeneration += 1;
    set({ logoutFailed: false });
    // A refresh and a sign-out must not overlap: the refresh answer carries a new
    // session cookie, which would outlive the session that is being ended.
    const pendingRefresh = refreshInFlight;
    logoutInFlight = (async () => {
      let ended = false;
      await pendingRefresh?.catch(() => {});
      try {
        const { status } = await webApi.post(
          "/api/auth/logout",
          {},
          {
            headers: { "content-type": "application/json" },
            validateStatus: () => true,
          },
        );
        // 401 and 403: there is no session left to end.
        ended = (status >= 200 && status < 300) || status === 401 || status === 403;
      } catch {
        // No answer: the session cookie may still be valid.
      }
      if (!ended) {
        // Only the server can drop the cookie; a guest view would be a lie.
        set({ logoutFailed: true });
        return false;
      }
      // Drops the refresh that has been waiting for this.
      sessionGeneration += 1;
      clearOfflineList();
      set({ user: null, accessToken: null });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("saved:clear"));
      }
      return true;
    })().finally(() => {
      logoutInFlight = null;
    });
    return logoutInFlight;
  },
  refresh: () => {
    // Multiple requests can discover expiry together. Rotate the refresh
    // cookie once so parallel requests cannot invalidate each other's session.
    if (refreshInFlight) return refreshInFlight;
    const generation = sessionGeneration;
    refreshInFlight = (async () => {
      if (get().isVerifyRoute) {
        return;
      }
      if (logoutInFlight) {
        await logoutInFlight;
        if (generation !== sessionGeneration) return;
      }

      let response;
      try {
        response = await webApi.post<AuthPayload>(
          "/api/auth/refresh",
          {},
          {
            headers: { "content-type": "application/json" },
            validateStatus: () => true,
          },
        );
      } catch (error) {
        throw new AuthTransientError(
          "refresh failed",
          isNotSent(error) ? "offline" : null,
        );
      }

      if (generation !== sessionGeneration) return;
      if (response.status === 401 || response.status === 403) {
        clearOfflineList();
        set({ user: null, accessToken: null });
        return;
      }

      if (response.status < 200 || response.status >= 300) {
        throw new AuthTransientError(
          `refresh failed with ${response.status}`,
          isNotSent(response)
            ? "limit"
            : response.status === 429
              ? "throttled"
              : null,
        );
      }

      const result = toAuthResult(response.data);
      if (!result) {
        throw new AuthTransientError("refresh returned invalid JSON");
      }

      markSignedIn();
      setOfflineOwner(result.user.id);
      set({ user: result.user, accessToken: result.accessToken });
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  },
  updateUsername: async (username: string) => {
    const current = get().user;
    const response = await fetchWithAuth(
      "/api/me",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username }),
        // Setting the same name twice changes nothing.
        wake: "repeat",
      },
      current?.id,
    );
    const payload = (await response.json().catch(() => null)) as
      | (Partial<{ username: string }> & AuthPayload)
      | null;

    if (!response.ok) {
      throw new AuthError(
        getAuthMessage(payload, "Не вдалося оновити юзернейм"),
        payload?.code,
        response.status,
      );
    }

    const nextUsername =
      typeof payload?.username === "string"
        ? payload.username
        : username;
    if (current) {
      set({ user: { ...current, username: nextUsername } });
    }
  },
}));

/** Fetch an app API with the current session, refreshing once after expiry. */
export async function fetchWithAuth(
  url: string,
  init: RequestInit & { wake?: WakePolicy } = {},
  expectedUserId?: string,
) {
  init.signal?.throwIfAborted();
  const initial = useAuthStore.getState();
  if (expectedUserId && initial.user?.id !== expectedUserId) {
    throw new AuthError(
      "Увійди в той самий акаунт, щоб зберегти зміни.",
      undefined,
      401,
    );
  }
  const send = (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    else headers.delete("authorization");
    return backendFetch(url, { ...init, headers });
  };
  const response = await send(initial.accessToken);
  if (response.status !== 401 || !initial.accessToken) return response;
  init.signal?.throwIfAborted();
  const current = useAuthStore.getState();
  if (current.user?.id !== initial.user?.id) return response;
  if (current.accessToken === initial.accessToken) await current.refresh();
  init.signal?.throwIfAborted();
  const refreshed = useAuthStore.getState();
  if (!refreshed.accessToken || refreshed.user?.id !== initial.user?.id)
    return response;
  return send(refreshed.accessToken);
}

const LOGOUT_NOTICE_MS = 8000;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isVerifyRoute = pathname?.startsWith("/auth/verify") ?? false;

  useEffect(() => {
    useAuthStore.getState().setVerifyRoute(isVerifyRoute);
    void useAuthStore.getState().boot();
  }, [isVerifyRoute]);

  const logoutFailed = useAuthStore(
    (state) => state.logoutFailed && Boolean(state.user),
  );
  // The wake overlay covers the notice, so its time runs only once that is gone.
  const covered = useWakeStore((state) => state.status !== "idle");
  useEffect(() => {
    if (!logoutFailed || covered) return;
    const timer = window.setTimeout(
      () => useAuthStore.setState({ logoutFailed: false }),
      LOGOUT_NOTICE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [logoutFailed, covered]);

  return (
    <>
      {children}
      {logoutFailed ? (
        // Raised above the mobile navigation.
        <div
          className="toast-stack"
          role="alert"
          style={{
            bottom: "calc(5.5rem + env(safe-area-inset-bottom))",
            zIndex: 200,
          }}
        >
          <div className="toast toast--warning">
            <span className="toast__msg">Не вдалося вийти. Спробуй ще раз.</span>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function useAuth() {
  return useAuthStore(
    useShallow((state) => ({
      user: state.user,
      accessToken: state.accessToken,
      isLoading: state.isLoading,
      login: state.login,
      register: state.register,
      logout: state.logout,
      refresh: state.refresh,
      updateUsername: state.updateUsername,
    })),
  );
}

export { AuthError };
