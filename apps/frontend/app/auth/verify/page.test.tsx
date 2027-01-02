import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copy } from "../../../src/shared/lib/strings";
import { authCopy } from "../../../src/widgets/authCopy";
import VerifyEmailPage from "./page";

const requestApi = vi.fn();
const replace = vi.fn();
const router = { replace };
let user: { id: string } | null = null;

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams("token=abc"),
}));
vi.mock("../../../src/shared/api/http", () => ({
  requestApi: (config: unknown) => requestApi(config),
}));
vi.mock("../../../src/shared/state/auth", () => ({
  useAuth: () => ({ user }),
}));
vi.mock("../../../src/widgets/AuthModal", () => ({
  AuthModal: (props: {
    isOpen: boolean;
    initialMode: string;
    notice?: string;
    onClose: () => void;
  }) =>
    props.isOpen ? (
      <button type="button" onClick={props.onClose}>
        dialog {props.initialMode} {props.notice}
      </button>
    ) : null,
}));

beforeEach(() => {
  requestApi.mockReset();
  replace.mockReset();
  user = null;
});
afterEach(cleanup);

const open = () => act(async () => void render(<VerifyEmailPage />));

it("promises what was saved only in the browser that saved it", () => {
  for (const text of [
    authCopy.verifiedText,
    authCopy.verifiedNotice,
    authCopy.unverifiedNext,
  ]) {
    expect(text).toMatch(/додасться, коли ввійдеш у тому браузері, де зберігав/);
    expect(text).not.toContain("свій список");
  }
});

it("asks to sign in after confirming, then shows the saved list", async () => {
  requestApi.mockResolvedValue({ ok: true, status: 200, payload: { status: "verified" } });
  const view = await act(async () => render(<VerifyEmailPage />));

  expect(screen.getByText(authCopy.verifiedText)).toBeInTheDocument();
  expect(replace).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: `dialog login ${authCopy.verifiedNotice}` }),
  );
  const signIn = screen.getByRole("button", { name: copy.auth.signIn });
  expect(signIn).toHaveFocus();
  fireEvent.click(signIn);
  expect(screen.getByRole("button", { name: /^dialog login/ })).toBeInTheDocument();

  user = { id: "u1" };
  view.rerender(<VerifyEmailPage />);
  expect(replace).toHaveBeenCalledWith("/saved");
});

it("opens sign-in for a used link only when asked", async () => {
  requestApi.mockResolvedValue({ ok: false, status: 409, payload: { code: "token_used" } });
  await open();

  expect(screen.getByText(copy.auth.verifyErrorUsed)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "dialog login" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: copy.auth.verifyBackLogin }));
  expect(screen.getByRole("button", { name: "dialog login" })).toBeInTheDocument();
});

it("shows its own words for an unknown failure", async () => {
  requestApi.mockResolvedValue({ ok: false, status: 500, payload: { error: "internal server error" } });
  await open();

  expect(screen.getByText(authCopy.verifyUnavailable)).toBeInTheDocument();
  expect(screen.queryByText("internal server error")).toBeNull();
});

it("does not let an earlier session hide a dead link", async () => {
  user = { id: "other" };
  requestApi.mockResolvedValue({ ok: false, status: 410, payload: { code: "token_expired" } });
  await open();

  expect(screen.getByText(copy.auth.verifyErrorExpired)).toBeInTheDocument();
  expect(replace).not.toHaveBeenCalled();
});
