import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";

// Every test starts with a backend that has just answered, so a write is not
// preceded by a health check. Tests of the wake itself reset this.
beforeEach(async () => {
  if (typeof window === "undefined") return;
  const { resetBackendWake } = await import("./src/shared/state/backendWake");
  resetBackendWake({ lastContact: Date.now() });
});
