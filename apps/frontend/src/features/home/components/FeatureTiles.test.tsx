import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { FeatureTiles } from "./FeatureTiles";

it.each([0, 1, 25])("keeps one picker with %i saved titles", (savedCount) => {
  render(<FeatureTiles savedCount={savedCount} />);
  expect(screen.getByText("Підбір за настроєм").closest("a")).toHaveAttribute("href", "/mood");
  expect(screen.queryByText("Кінопідбірник")).toBeNull();
});
