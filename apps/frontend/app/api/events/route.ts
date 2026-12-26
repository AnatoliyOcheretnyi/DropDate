import { NextRequest } from "next/server";
import { proxyBackend } from "../../../src/shared/api/backendProxy";

export function POST(request: NextRequest) {
  return proxyBackend(request, "/events", {
    forwardAuth: false,
    forwardQuery: false,
    timeoutMs: 3000,
  });
}
