import { NextRequest } from "next/server";
import { proxyBackend } from "../../../../src/shared/api/backendProxy";

export function POST(request: NextRequest) {
  return proxyBackend(request, "/auth/login", {
    forwardAuth: false,
    forwardQuery: false,
    forwardSetCookie: true,
    // Longer than a wake: a login is sent once and must not be cut off.
    timeoutMs: 90_000,
  });
}
