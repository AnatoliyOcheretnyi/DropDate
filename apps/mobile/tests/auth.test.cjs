const { test } = require("node:test");
const assert = require("node:assert/strict");
const load = require("./load-ts.cjs");
function setup() {
  let token = "old";
  let requests = 0;
  let resolve;
  const response = new Promise((r) => {
    resolve = r;
  });
  const { useAuthStore } = load("src/features/auth/store/authStore.ts", {
    "../../../shared/utils/secureSession": {
      readRefreshToken: async () => token,
      writeRefreshToken: async (next) => {
        token = next;
      },
    },
    "../../../shared/api/client": {
      configureApiAuth: () => {},
      apiRequest: async (path) => {
        if (path === "/auth/refresh") {
          requests++;
          return response;
        }
      },
    },
    "../../../shared/api/errors": { ApiError: class extends Error {} },
    "../../../shared/api/queryClient": {
      clearUserSessionCache: async () => {},
    },
    "../../../shared/utils/storage": {
      storageDelete: () => {},
      storageGetString: () => null,
      storageSetString: () => {},
      storageKeys: {},
    },
    "../../profile/store/tasteStore": { clearTasteSession: () => {} },
  });
  useAuthStore.setState({
    refreshToken: token,
    user: { id: "one", email: "test@example.test" },
  });
  return {
    store: useAuthStore,
    requests: () => requests,
    token: () => token,
    resolve: () =>
      resolve({
        accessToken: "access",
        refreshToken: "rotated",
        user: { id: "one", email: "test@example.test" },
      }),
  };
}
test("foreground and API refresh share one token rotation", async () => {
  const s = setup();
  const first = s.store.getState().refresh();
  const second = s.store.getState().refresh();
  assert.equal(first, second);
  assert.equal(s.requests(), 1);
  s.resolve();
  assert.equal(await first, true);
  assert.equal(s.token(), "rotated");
});
test("late refresh response cannot restore a signed-out account", async () => {
  const s = setup();
  const pending = s.store.getState().refresh();
  await s.store.getState().logout();
  s.resolve();
  assert.equal(await pending, false);
  assert.equal(s.store.getState().user, null);
  assert.equal(s.token(), null);
});

class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const { copy } = load("../../libs/shared/src/strings.ts");

function resetStore(respond = async () => ({ status: "sent" })) {
  const calls = [];
  const { useAuthStore } = load("src/features/auth/store/authStore.ts", {
    "../../../shared/utils/secureSession": {
      readRefreshToken: async () => null,
      writeRefreshToken: async () => assert.fail("session was written"),
    },
    "../../../shared/api/client": {
      configureApiAuth: () => {},
      apiRequest: async (path, options) => {
        calls.push({ path, options });
        return respond();
      },
    },
    "../../../shared/api/errors": { ApiError },
    "../../../shared/api/queryClient": {
      clearUserSessionCache: async () => assert.fail("cache was cleared"),
    },
    "../../../shared/utils/storage": {
      storageDelete: () => assert.fail("storage was changed"),
      storageGetString: () => null,
      storageSetString: () => assert.fail("storage was changed"),
      storageKeys: {},
    },
    "../../profile/store/tasteStore": { clearTasteSession: () => {} },
  });
  return { store: useAuthStore, calls };
}

// Runs the real hook over the real store; calling render() again is a rerender.
function authScreen(respond, os = "android") {
  const { store, calls } = resetStore(respond);
  const slots = [];
  const announced = [];
  let index = 0;
  const slot = (initial) => {
    const at = index++;
    if (!(at in slots)) slots[at] = initial;
    return at;
  };
  const { useAuthScreen } = load("src/features/auth/hooks/useAuthScreen.ts", {
    react: {
      useState: (initial) => {
        const at = slot(initial);
        return [
          slots[at],
          (next) => {
            slots[at] = typeof next === "function" ? next(slots[at]) : next;
          },
        ];
      },
      useRef: (initial) => slots[slot({ current: initial })],
      useMemo: (make) => make(),
    },
    "react-native": {
      Platform: { OS: os },
      AccessibilityInfo: {
        announceForAccessibility: (text) => announced.push(text),
      },
    },
    "expo-router": { useRouter: () => ({ replace: () => {} }) },
    "../store/authStore": { useAuth: () => store.getState() },
    "../../../shared/strings": { copy },
  });
  const render = () => {
    index = 0;
    return useAuthScreen();
  };
  return { render, calls, announced, store };
}

test("password reset request posts the address and keeps the session", async () => {
  const s = resetStore();
  const user = { id: "one", email: "test@example.test" };
  s.store.setState({ user, accessToken: "access", refreshToken: "refresh" });
  const result = await s.store
    .getState()
    .requestPasswordReset("test@example.test");
  assert.equal(result.status, "ok");
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].path, "/auth/password/forgot");
  assert.equal(s.calls[0].options.method, "POST");
  assert.equal(
    JSON.stringify(s.calls[0].options.body),
    '{"email":"test@example.test"}',
  );
  assert.equal(s.calls[0].options.auth, undefined);
  assert.equal(s.store.getState().user, user);
  assert.equal(s.store.getState().accessToken, "access");
  assert.equal(s.store.getState().refreshToken, "refresh");
});

test("password reset request reports the error code and HTTP status", async () => {
  const s = resetStore(async () => {
    throw new ApiError("invalid email", 400, "invalid_email");
  });
  const result = await s.store.getState().requestPasswordReset("nope");
  assert.equal(result.status, "error");
  assert.equal(result.code, "invalid_email");
  assert.equal(result.httpStatus, 400);
});

test("forgot password sends the trimmed address with an empty password", async () => {
  for (const os of ["ios", "android"]) {
    const s = authScreen(undefined, os);
    s.render().setEmail("  test@example.test ");
    await s.render().handleForgotPassword();
    assert.equal(s.calls[0].options.body.email, "test@example.test");
    assert.equal(s.render().message, copy.auth.forgotSent);
    assert.equal(s.render().resetBusy, false);
    assert.equal(s.announced.join(), os === "ios" ? copy.auth.forgotSent : "");
  }
});

test("forgot password with an empty address sends nothing", async () => {
  const s = authScreen();
  s.render().setEmail("   ");
  await s.render().handleForgotPassword();
  assert.equal(s.calls.length, 0);
  assert.equal(s.render().message, copy.auth.errorInvalidEmail);
});

test("forgot password ignores a repeated tap and sign-in while busy", async () => {
  let release;
  const s = authScreen(() => new Promise((r) => (release = r)));
  s.render().setEmail("test@example.test");
  s.render().setPassword("secret");
  const form = s.render();
  const first = form.handleForgotPassword();
  await form.handleForgotPassword();
  await s.render().handleForgotPassword();
  await s.render().handleSubmit();
  assert.equal(s.calls.length, 1);
  assert.equal(s.render().resetBusy, true);
  release({ status: "sent" });
  await first;
  assert.equal(s.render().resetBusy, false);
});

test("forgot password never shows the server's text", async () => {
  const cases = [
    [new ApiError("server", 400, "invalid_email"), "errorInvalidEmail"],
    [new ApiError("server", 429), "errorTooManyRequests"],
    [
      new ApiError("server", 503, "email_unavailable"),
      "errorServiceUnavailable",
    ],
    [new ApiError("server", 502), "errorServiceUnavailable"],
    [new ApiError("404 page not found", 404), "errorGeneric"],
    [new Error("Network request failed"), "errorGeneric"],
  ];
  for (const [error, key] of cases) {
    const s = authScreen(async () => {
      throw error;
    });
    s.render().setEmail("test@example.test");
    await s.render().handleForgotPassword();
    assert.equal(s.render().message, copy.auth[key], error.message + key);
    assert.equal(s.render().resetBusy, false);
  }
});
