import { NextRequest } from "next/server";
import { proxyBackend } from "../../../src/shared/api/backendProxy";

// Public, and not kept here: the backend has its own cache, and a partial
// answer must not be served for an hour.
export function GET(request: NextRequest) {
  return proxyBackend(request, "/premieres", { forwardAuth: false });
}
