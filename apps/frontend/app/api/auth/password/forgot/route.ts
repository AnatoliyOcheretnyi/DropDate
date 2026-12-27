import { NextRequest } from "next/server";
import { proxyBackend } from "../../../../../src/shared/api/backendProxy";

export async function POST(request: NextRequest) {
  return proxyBackend(request, "/auth/password/forgot", {
    forwardAuth: false,
    forwardQuery: false,
    timeoutMs: 90_000,
  });
}
