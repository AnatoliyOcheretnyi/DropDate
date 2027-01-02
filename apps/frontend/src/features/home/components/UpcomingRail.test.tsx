import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { UpcomingRail } from "./UpcomingRail";

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock("../../../shared/state/auth", () => ({ useAuth: () => auth }));
vi.mock("../../../shared/ui/MovieInfoButton", () => ({ MovieInfoButton: () => null }));

afterEach(cleanup);

it.each([
  [null, "Сон: збережено"],
  [{ id: "u1" }, "Сон: нагадаємо"],
])("names a followed title by what will happen (%o)", (user, name) => {
  auth.user = user;
  render(
    <UpcomingRail
      items={[{ id: 1, mediaType: "movie", title: "Сон" }]}
      isLoading={false}
      getListTypes={() => ["follow"]}
      onChangeLists={() => {}}
    />,
  );
  expect(screen.getByRole("button", { name })).toBeInTheDocument();
});
