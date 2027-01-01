import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { Footer } from "./Footer";

it("keeps the footer links in the four navigation columns and omits store badges", () => {
  render(<Footer />);
  const footer = within(screen.getByRole("contentinfo"));

  expect(footer.getAllByRole("navigation")).toHaveLength(4);
  expect(footer.getAllByRole("link")).toHaveLength(15);
  expect(footer.getByRole("link", { name: "Світ кіно" })).toHaveAttribute("href", "/world");
  expect(footer.getByRole("link", { name: "Премʼєри" })).toHaveAttribute("href", "/calendar");
  expect(footer.getByRole("link", { name: "Підбір за настроєм" })).toHaveAttribute("href", "/mood");
  expect(footer.queryByRole("link", { name: "Кінопідбірник" })).toBeNull();
  for (const [name, href] of [
    ["Приватність", "/privacy"],
    ["Умови", "/terms"],
    ["Підтримка", "/support"],
    ["Видалення акаунта", "/account/delete"],
  ]) {
    expect(footer.getByRole("link", { name })).toHaveAttribute("href", href);
  }
  for (const link of footer.getAllByRole("link")) {
    expect(link.closest("nav")).toBeInTheDocument();
  }
  expect(footer.queryByRole("img")).not.toBeInTheDocument();
  expect(footer.getByText(`© ${new Date().getFullYear()} DropDate`)).toBeInTheDocument();
  expect(footer.queryByText(/Release radar/)).toBeNull();
});
