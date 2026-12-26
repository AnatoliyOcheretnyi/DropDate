import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { Footer } from "./Footer";

it("keeps the footer links in the three navigation columns and omits store badges", () => {
  render(<Footer />);
  const footer = within(screen.getByRole("contentinfo"));

  expect(footer.getAllByRole("navigation")).toHaveLength(3);
  expect(footer.getAllByRole("link")).toHaveLength(10);
  expect(footer.getByRole("link", { name: "Підбір за настроєм" })).toHaveAttribute("href", "/mood");
  expect(footer.queryByRole("link", { name: "Кінопідбірник" })).toBeNull();
  for (const link of footer.getAllByRole("link")) {
    expect(link.closest("nav")).toBeInTheDocument();
  }
  expect(footer.queryByRole("img")).not.toBeInTheDocument();
  expect(footer.getByText(/Release radar for film and TV drops/)).toBeInTheDocument();
});
