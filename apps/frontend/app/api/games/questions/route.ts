import { NextRequest, NextResponse } from "next/server";
import { cacheKey, withPublicCache } from "../../../../src/shared/api/publicCache";

const DEFAULT_BACKEND_URL = "http://localhost:8080";
const FRAME_KEEP_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** The frame changes at midnight UTC: never keep it past the day it is for. */
function frameKeptUntil({ meta }: { meta?: { day?: unknown } }) {
  // Without the day it is not known when the answer goes out of date.
  const start = Date.parse(`${meta?.day}T00:00:00Z`);
  return Number.isNaN(start) ? 0 : Math.min(Date.now() + FRAME_KEEP_MS, start + DAY_MS);
}

export async function GET(request: NextRequest) {
  const backendBase = process.env.BACKEND_URL || DEFAULT_BACKEND_URL;
  const backendURL = new URL("/games/questions", backendBase);
  const { searchParams } = new URL(request.url);
  searchParams.forEach((value, key) => backendURL.searchParams.set(key, value));

  // Only the frame of the day is the same for everyone; other games draw anew.
  if (backendURL.searchParams.get("mode") !== "frame") return ask(backendURL);
  return withPublicCache(
    cacheKey("/games/questions", backendURL.searchParams),
    frameKeptUntil,
    () => ask(backendURL),
  );
}

async function ask(backendURL: URL) {
  try {
    const backendResponse = await fetch(backendURL, {
      headers: { accept: "application/json" },
      cache: "no-store",
    });

    const payload = await backendResponse
      .json()
      .catch(() => ({ message: "DropDate backend повернув не JSON" }));

    return NextResponse.json(payload, { status: backendResponse.status });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Не вдалося зʼєднатись із бекендом";
    return NextResponse.json({ message }, { status: 502 });
  }
}
