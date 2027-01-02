import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PrivacyPage from "./page";

// The frame around the text has the site header, which needs the whole app.
vi.mock("../../src/features/legal/screens/LegalScreen", () => ({
  LegalScreen: ({ sections }: { sections: { body: React.ReactNode }[] }) => (
    <>{sections.map((section, index) => <div key={index}>{section.body}</div>)}</>
  ),
}));

afterEach(cleanup);

it("says how long guest saves live and what a sign-out leaves", () => {
  render(<PrivacyPage />);
  const text = document.body.textContent;
  expect(text).toContain("90 днів від останнього додавання");
  expect(text).toContain("щонайменше ще 30 днів після цієї дати");
  expect(text).toContain("Вихід з акаунта не стирає того, що ще не дійшло до акаунта");
});
