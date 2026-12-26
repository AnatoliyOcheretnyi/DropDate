// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import TitleDetailsPage, { generateMetadata } from "./page";

const request = vi.hoisted(() => ({ mode: null as string | null, load: vi.fn() }));
vi.mock("next/headers", () => ({ headers: () => ({ get: () => request.mode }) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("../../../../src/features/titleDetails/server/loadTitle", () => ({
  loadTitle: request.load,
}));
vi.mock("../../../../src/features/titleDetails/screens/TitleDetailsScreen", () => ({
  TitleDetailsScreen: () => null,
}));

const params = { mediaType: "movie", id: "7" };

describe("title page", () => {
  afterEach(() => {
    request.mode = null;
    vi.resetAllMocks();
  });

  it.each([null, "cors"])("refuses a bad address without a backend call (mode %s)", async (mode) => {
    request.mode = mode;
    for (const bad of [{ mediaType: "game", id: "7" }, { mediaType: "tv", id: "x" }]) {
      await expect(generateMetadata({ params: bad })).rejects.toThrow("NEXT_NOT_FOUND");
      await expect(TitleDetailsPage({ params: bad })).rejects.toThrow("NEXT_NOT_FOUND");
    }
    expect(request.load).not.toHaveBeenCalled();
  });

  it("answers not found when the backend does", async () => {
    request.load.mockResolvedValue({ kind: "notFound" });
    await expect(generateMetadata({ params })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(TitleDetailsPage({ params })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("shows the screen without server words when the backend fails", async () => {
    request.load.mockResolvedValue({ kind: "unavailable" });
    expect(await generateMetadata({ params })).toEqual({
      alternates: { canonical: "/title/movie/7" },
    });
    expect((await TitleDetailsPage({ params })).props.initialContent).toBeUndefined();
  });

  it("does not ask the backend on a click inside the site", async () => {
    request.mode = "cors";
    await generateMetadata({ params });
    expect((await TitleDetailsPage({ params })).props.initialContent).toBeUndefined();
    expect(request.load).not.toHaveBeenCalled();
  });

  it("passes the server words to the screen on a full load", async () => {
    request.mode = "navigate";
    request.load.mockResolvedValue({ kind: "ok", details: { id: 7, mediaType: "movie", title: "Маяк" } });
    expect((await TitleDetailsPage({ params })).props.initialContent).toBeDefined();
  });
});
