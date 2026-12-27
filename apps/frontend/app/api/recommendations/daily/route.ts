import { NextRequest } from "next/server";
import { proxyBackend } from "../../../../src/shared/api/backendProxy";

export function GET(request: NextRequest) {
  return proxyBackend(request, "/recommendations/daily");
}

export function POST(request: NextRequest) {
  // Sent once, so it has to outlast a wake of about a minute.
  return proxyBackend(request, "/recommendations/daily", { timeoutMs: 90_000 });
}
