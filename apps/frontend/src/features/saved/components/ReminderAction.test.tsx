import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ListType } from "../../../shared/types/releases";
import { useGuestSaves } from "../store/guestSaves";
import { ReminderAction, useReminder } from "./ReminderAction";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock("../../../shared/state/auth", () => ({
  useAuth: () => ({ user: auth.user, accessToken: null, isLoading: false }),
}));
vi.mock("../../../widgets/AuthModal", () => ({ AuthModal: () => null }));

beforeEach(() => {
  auth.user = null;
  useGuestSaves.setState({ storageUnavailable: false });
});
afterEach(cleanup);

function Reminder() {
  const [lists, setLists] = useState<ListType[]>([]);
  const { toggle, feedback } = useReminder(auth.user?.id);
  return (
    <>
      <ReminderAction
        className="x"
        lists={lists}
        ready
        onClick={() => toggle({ id: 1, mediaType: "movie", title: "Сон" }, lists, setLists, () => {})}
      />
      {feedback}
    </>
  );
}

const press = (name: string) =>
  act(() => void fireEvent.click(screen.getByRole("button", { name })));

it("tells a guest only that the date is saved in this browser", () => {
  render(<Reminder />);
  press("Нагадати");

  expect(screen.getByRole("button", { name: "Збережено" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status").textContent?.trim()).toBe(
    "Збережено в цьому браузері. З акаунтом нагадування з’явиться під дзвіночком на сайті.",
  );

  press("Збережено");
  expect(screen.getByRole("status").textContent?.trim()).toBe("Прибрано з «Підписки».");
});

it("does not claim a guest's choice is kept when the browser refuses", () => {
  useGuestSaves.setState({ storageUnavailable: true });
  render(<Reminder />);
  press("Нагадати");

  expect(screen.getByRole("status").textContent?.trim()).toBe(
    "Зміни лише в цій вкладці. З акаунтом нагадування з’явиться під дзвіночком на сайті.",
  );
});

it("tells an account where the reminder will appear", () => {
  auth.user = { id: "u1" };
  render(<Reminder />);
  press("Нагадати");

  expect(screen.getByRole("button", { name: "Нагадаємо" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status").textContent?.trim()).toBe(
    "Нагадаємо: коли вийде, з’явиться під дзвіночком на сайті.",
  );
  press("Нагадаємо");
  expect(screen.getByRole("status").textContent?.trim()).toBe("Нагадування вимкнено.");
});
