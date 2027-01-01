import { NextRequest } from "next/server";
import { proxyBackend } from "../../../../src/shared/api/backendProxy";

// Cached and anonymous: the answer is the same for everyone.
export function GET(request: NextRequest) {
  return proxyBackend(request, "/recommendations/similar", {
    revalidate: 3600,
    forwardAuth: false,
  });
}
