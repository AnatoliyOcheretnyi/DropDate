import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Person } from "../../../shared/lib/release";
import { PersonHero } from "./PersonHero";

vi.mock("../../../shared/ui/CoverImage", () => ({
  CoverImage: ({ alt }: { alt: string }) => <img alt={alt} />,
}));

const basePerson: Person = {
  id: 1190668,
  name: "Test Actor",
  knownForDepartment: "Acting",
  placeOfBirth: "Manhattan, New York City, New York, USA",
};

function mount(person: Person) {
  return render(
    <PersonHero
      person={person}
      activeRole="actor"
      roleFollows={[]}
      isAuthed={false}
      onBack={vi.fn()}
      onToggleLikeFor={vi.fn()}
      onToggleSubscribeFor={vi.fn()}
      onToast={vi.fn()}
    />
  );
}

const originalScrollHeight = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollHeight"
);
const originalClientHeight = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "clientHeight"
);

function mockBioDimensions(scrollHeight: number, clientHeight: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("person-hero__bio-text")
        ? scrollHeight
        : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      return this.classList?.contains("person-hero__bio-text")
        ? clientHeight
        : 0;
    },
  });
}

function restoreBioDimensions() {
  if (originalScrollHeight) {
    Object.defineProperty(
      HTMLElement.prototype,
      "scrollHeight",
      originalScrollHeight
    );
  }
  if (originalClientHeight) {
    Object.defineProperty(
      HTMLElement.prototype,
      "clientHeight",
      originalClientHeight
    );
  }
}

describe("PersonHero", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    restoreBioDimensions();
  });

  it("translates known-for department into Ukrainian", () => {
    mount({ ...basePerson, knownForDepartment: "Camera" });

    expect(screen.getByText("Операторська робота")).toBeInTheDocument();
    expect(screen.queryByText("Camera")).not.toBeInTheDocument();
  });

  it("translates Acting department to Ukrainian instead of raw English", () => {
    mount(basePerson);

    expect(screen.queryByText("Acting")).not.toBeInTheDocument();
    expect(screen.getAllByText("Актор").length).toBeGreaterThanOrEqual(1);
  });

  it("marks untranslated English biography, clamps it and lets user expand it when it overflows", () => {
    mockBioDimensions(307, 77);
    const englishBio =
      "An acclaimed performer born in New York who began acting on stage as a teenager and later starred in dozens of films across drama, comedy and science fiction productions worldwide.";
    mount({ ...basePerson, biography: englishBio });

    expect(
      screen.getByText("Біографія поки лише англійською")
    ).toBeInTheDocument();
    const bioText = screen.getByText(englishBio);
    expect(bioText).toHaveClass("person-hero__bio-text--clamped");

    const toggle = screen.getByRole("button", { name: "Більше" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(bioText).not.toHaveClass("person-hero__bio-text--clamped");
    expect(screen.getByRole("button", { name: "Згорнути" })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("shows expand button for a 139-character English biography when it overflows on a phone", () => {
    mockBioDimensions(307, 77);
    const bio139 =
      "An acclaimed performer born in New York who began acting on stage as a teenager and later starred in dozens of films across drama globally.";
    expect(bio139).toHaveLength(139);
    mount({ ...basePerson, biography: bio139 });

    expect(
      screen.getByText("Біографія поки лише англійською")
    ).toBeInTheDocument();
    expect(screen.getByText(bio139)).toHaveClass(
      "person-hero__bio-text--clamped"
    );
    expect(screen.getByRole("button", { name: "Більше" })).toBeInTheDocument();
  });

  it("hides expand button for a long English biography that fits in 3 lines on desktop", () => {
    mockBioDimensions(77, 77);
    const bio150 =
      "An acclaimed performer born in New York who began acting on stage as a teenager and later starred in dozens of films across drama and comedy globally.";
    mount({ ...basePerson, biography: bio150 });

    expect(
      screen.getByText("Біографія поки лише англійською")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Більше" })
    ).not.toBeInTheDocument();
  });

  it("shows notice without expand button for a short English biography", () => {
    mockBioDimensions(25, 25);
    mount({ ...basePerson, biography: "American actor." });

    expect(
      screen.getByText("Біографія поки лише англійською")
    ).toBeInTheDocument();
    expect(screen.getByText("American actor.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Більше" })
    ).not.toBeInTheDocument();
  });

  it("does not show English notice for a Ukrainian biography", () => {
    const ukrBio = "Народився в Нью-Йорку і знявся у фільмі Inception.";
    mount({ ...basePerson, biography: ukrBio });

    expect(
      screen.queryByText("Біографія поки лише англійською")
    ).not.toBeInTheDocument();
    expect(screen.getByText(ukrBio)).not.toHaveClass(
      "person-hero__bio-text--clamped"
    );
  });

  it("renders nothing for an empty biography", () => {
    mount({ ...basePerson, biography: "   " });

    expect(
      screen.queryByText("Біографія поки лише англійською")
    ).not.toBeInTheDocument();
  });
});
