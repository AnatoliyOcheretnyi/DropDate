import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copy } from "../../../src/shared/lib/strings";
import { ResetPasswordScreen } from "./ResetPasswordScreen";

const requestApi = vi.fn();
const refresh = vi.fn();
const track = vi.fn();
vi.mock("../../../src/shared/api/http", () => ({
  requestApi: (config: unknown) => requestApi(config),
}));
vi.mock("../../../src/shared/state/auth", () => ({
  useAuth: () => ({ user: null, refresh }),
}));
vi.mock("../../../src/shared/lib/analytics", () => ({
  track: (...args: unknown[]) => track(...args),
}));
vi.mock("../../../src/widgets/AuthModal", () => ({
  AuthModal: (props: { isOpen: boolean; initialMode: string }) =>
    props.isOpen ? <div>modal:{props.initialMode}</div> : null,
}));

const TOKEN = "v1.user.123.mac_-x";

beforeEach(() => {
  requestApi.mockReset();
  refresh.mockReset().mockResolvedValue(undefined);
  window.history.replaceState(null, "", `/auth/reset#token=${TOKEN}`);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = () =>
  render(
    <StrictMode>
      <ResetPasswordScreen />
    </StrictMode>,
  );

async function submit(password = " Secret1! ", confirm = password) {
  fireEvent.change(screen.getByLabelText(copy.auth.newPasswordLabel), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText(copy.auth.confirmPasswordLabel), {
    target: { value: confirm },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: copy.auth.resetSubmit }));
  });
}

it("cleans the address, keeps the token through StrictMode and sends it only in the body", async () => {
  const log = vi.spyOn(console, "log");
  const store = vi.spyOn(Storage.prototype, "setItem");
  requestApi.mockResolvedValue({ ok: true, status: 200, payload: { status: "reset" } });
  // A failing refresh must not hide that the reset succeeded.
  refresh.mockRejectedValue(new Error("offline"));

  open();
  expect(window.location.href).not.toContain(TOKEN);
  expect(window.location.pathname).toBe("/auth/reset");
  await submit();

  expect(requestApi).toHaveBeenCalledWith(
    expect.objectContaining({
      url: "/api/auth/password/reset",
      method: "POST",
      data: { token: TOKEN, password: " Secret1! " },
    }),
  );
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByText(copy.auth.resetSuccessText)).toBeInTheDocument();
  const signIn = screen.getByRole("button", { name: copy.auth.signIn });
  expect(signIn).toHaveFocus();
  fireEvent.click(signIn);
  expect(screen.getByText("modal:login")).toBeInTheDocument();
  expect(
    JSON.stringify([track.mock.calls, log.mock.calls, store.mock.calls]),
  ).not.toContain(TOKEN);
});

it.each(["/auth/reset", "/auth/reset#token=", "/auth/reset#other=1"])(
  "calls %s invalid without a request and offers a new letter",
  (url) => {
    window.history.replaceState(null, "", url);
    open();

    expect(screen.getByText(copy.auth.resetInvalidLink)).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: copy.auth.forgotTitle }));
    expect(screen.getByText("modal:forgot")).toBeInTheDocument();
    expect(requestApi).not.toHaveBeenCalled();
  },
);

it("stops a mismatch before sending", async () => {
  open();
  await submit("Secret1!", "Secret2!");

  expect(screen.getByRole("alert")).toHaveTextContent(copy.auth.errorPasswordMismatch);
  expect(requestApi).not.toHaveBeenCalled();
});

it("replaces the form when the server calls the link invalid", async () => {
  requestApi.mockResolvedValue({ ok: false, status: 400, payload: { code: "invalid_token" } });
  open();
  await submit();

  expect(screen.getByText(copy.auth.resetInvalidLink)).toHaveFocus();
  expect(screen.queryByRole("button", { name: copy.auth.resetSubmit })).toBeNull();
});

it.each([
  [400, { code: "weak_password", details: { missing: ["digit"] } }, copy.auth.errorWeakPassword],
  [400, { code: "weak_password" }, copy.auth.errorWeakPassword],
  [400, { code: "weak_password", details: { missing: ["max_length"] } }, copy.auth.errorPasswordTooLong],
  [429, { error: "rate limit exceeded" }, copy.auth.errorTooManyRequests],
  [500, { code: "internal_error", error: "boom" }, copy.auth.errorServiceUnavailable],
  [404, { message: "older backend" }, copy.auth.errorGeneric],
  [200, { message: "not JSON" }, copy.auth.errorGeneric],
])("keeps the form after %i %j", async (status, payload, text) => {
  requestApi.mockResolvedValue({ ok: status === 200, status, payload });
  open();
  await submit();

  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(screen.getByRole("button", { name: copy.auth.resetSubmit })).toBeEnabled();
  expect(screen.queryByText(copy.auth.resetSuccessText)).toBeNull();
});

it("sends once while the answer is slow", async () => {
  requestApi.mockReturnValue(new Promise(() => {}));
  open();
  await submit();

  const busy = screen.getByRole("button", { name: copy.auth.loading });
  expect(busy).toBeDisabled();
  fireEvent.click(busy);
  expect(requestApi).toHaveBeenCalledTimes(1);
});
