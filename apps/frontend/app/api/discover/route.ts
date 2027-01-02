import { NextRequest, NextResponse } from "next/server";
import { proxyBackend } from "../../../src/shared/api/backendProxy";

const FORWARDED = ["genres", "countries", "page"];

export function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  if (!searchParams.get("genres") && !searchParams.get("countries")) {
    return NextResponse.json(
      { message: "genres or countries is required" },
      { status: 400 }
    );
  }

  // Only what the backend reads: anything else would only split the cache.
  const query = new URLSearchParams();
  for (const name of FORWARDED) {
    const value = searchParams.get(name);
    if (value) query.set(name, value);
  }
  if (searchParams.get("known") === "1") query.set("known", "1");
  // Cached and anonymous: the backend's quota is shared by the site's visitors.
  return proxyBackend(request, `/discover?${query}`, {
    forwardQuery: false,
    revalidate: 3600,
    forwardAuth: false,
  });
}
