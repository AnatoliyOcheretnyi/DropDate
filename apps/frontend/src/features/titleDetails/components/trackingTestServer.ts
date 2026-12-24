import type { SeriesTracking } from "../../../shared/lib/tracking";

export const watching: SeriesTracking = { inProgress: true, completed: false, rewatch: false, seasonNumber: 1, episodeNumber: 3, availability: "aired" };
export const completed: SeriesTracking = { inProgress: false, completed: true, rewatch: false, seasonNumber: 2, episodeNumber: 4 };

export const seasons = [
  { seasonNumber: 1, name: "Сезон 1", episodeCount: 8 },
  { seasonNumber: 2, name: "Сезон 2", episodeCount: 4 },
];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A stand-in for the backend; change its fields to steer a test. */
export function fakeServer() {
  const server = {
    tracking: watching,
    saved: watching,
    readStatus: 200,
    writeStatus: 200,
    writes: [] as unknown[],
    fetch: async (url: string, init: RequestInit = {}) => {
      if (init.method === "POST") {
        server.writes.push([url, JSON.parse(String(init.body))]);
        if (server.writeStatus !== 200) return json({}, server.writeStatus);
        server.tracking = server.saved;
        return json(url.endsWith("tracking") ? { tracking: server.saved } : { status: "updated" });
      }
      if (url.startsWith("/api/episodes/tracking")) return json({ tracking: server.tracking }, server.readStatus);
      return json({ items: [] });
    },
  };
  return server;
}
