import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DeleteAccountPage from "./account/delete/page";
import PrivacyPage from "./privacy/page";
import SupportPage from "./support/page";
import TermsPage from "./terms/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../src/features/saved/hooks/useSavedReleases", () => ({
  useSavedReleases: () => ({ savedCount: 0 }),
}));
vi.mock("../src/widgets/AppPageShell", () => ({
  AppPageShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it.each([
  [PrivacyPage, "Приватність"],
  [TermsPage, "Умови користування"],
  [SupportPage, "Підтримка"],
  [DeleteAccountPage, "Видалення акаунта"],
])("renders one h1: %#", (Page, title) => {
  render(<Page />);
  expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([title]);
});

describe.each([
  ["support", SupportPage, ""],
  ["account deletion", DeleteAccountPage, `?subject=${encodeURIComponent("Видалення акаунта DropDate")}`],
])("the support address on %s", (_, Page, query) => {
  const mailLinks = () =>
    screen.queryAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("mailto:"));

  it.each([undefined, "", "   "])("says it is coming when the variable is %j", (value) => {
    vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", value);
    render(<Page />);
    expect(screen.getByText(/Адреса підтримки скоро з’явиться/)).toBeInTheDocument();
    expect(mailLinks()).toEqual([]);
    expect(document.body.textContent).not.toContain("@");
  });

  it("links the configured address", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPPORT_EMAIL", " help@example.org ");
    render(<Page />);
    expect(screen.getByRole("link", { name: "help@example.org" })).toHaveAttribute(
      "href",
      `mailto:help@example.org${query}`,
    );
    expect(mailLinks()).toHaveLength(1);
    expect(screen.queryByText(/скоро з’явиться/)).toBeNull();
  });
});
