import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copy } from "../shared/lib/strings";
import { AuthModal } from "./AuthModal";

const requestApi = vi.fn();
vi.mock("../shared/api/http", () => ({
  requestApi: (config: unknown) => requestApi(config),
}));
vi.mock("../shared/state/auth", () => ({
  AuthError: class extends Error {},
  useAuth: () => ({ login: vi.fn(), register: vi.fn() }),
}));

beforeEach(() => {
  requestApi.mockReset();
});
afterEach(cleanup);

const emailInput = () => screen.getByLabelText(copy.auth.emailLabel);
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

function openForgot(email = " Me@Example.com ") {
  render(<AuthModal isOpen onClose={() => {}} />);
  fireEvent.change(emailInput(), { target: { value: email } });
  click(copy.auth.forgotLink);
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
  expect(screen.getByRole("button", { name: copy.auth.forgotLink })).toHaveFocus();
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
