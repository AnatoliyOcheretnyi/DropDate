import { NextRequest } from "next/server";
import { proxyBackend } from "../../../src/shared/api/backendProxy";
import { cacheKey, withPublicCache } from "../../../src/shared/api/publicCache";

const KEEP_MS = 10 * 60_000;

// Public, the same for everyone, and kept here for ten minutes. A partial answer
// is never kept: the backend may have the rest a moment later.
export function GET(request: NextRequest) {
  return withPublicCache(
    cacheKey("/premieres", request.nextUrl.searchParams),
    () => Date.now() + KEEP_MS,
    () => proxyBackend(request, "/premieres", { forwardAuth: false }),
  );
}
