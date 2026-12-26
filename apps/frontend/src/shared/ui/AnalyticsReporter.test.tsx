import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { track } from "../lib/analytics";
import { AnalyticsReporter } from "./AnalyticsReporter";

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams("query=secret&token=secret"),
}));
vi.mock("../lib/analytics", async (original) => ({
  ...(await original<typeof import("../lib/analytics")>()),
  track: vi.fn(),
}));

beforeEach(() => vi.mocked(track).mockReset());

describe("AnalyticsReporter", () => {
  it("reports one page_view per pathname, as a route template without the query", () => {
    pathname = "/shared/secret-token";
    const view = render(<AnalyticsReporter />);
    view.rerender(<AnalyticsReporter />);
    expect(vi.mocked(track).mock.calls).toEqual([
      ["page_view", { route: "/shared/[token]" }],
    ]);

    pathname = "/search";
    view.rerender(<AnalyticsReporter />);
    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenLastCalledWith("page_view", { route: "/search" });
  });
});
