// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ANALYTICS_EVENTS,
  ANALYTICS_LIST_TYPES,
  ANALYTICS_MEDIA_TYPES,
  ANALYTICS_ROUTES,
  ANALYTICS_SURFACES,
} from "./analytics";

// The server rejects what it does not list, so the two sides must match. The
// frontend test target in project.json names this file as an input.
const server = readFileSync(
  resolve(
    __dirname,
    "../../../../backend/internal/transport/httpapi/handlers_events.go",
  ),
  "utf8",
).replace(/^\s*\/\/.*$/gm, "");

function declared(source: string, pattern: RegExp): string {
  const body = pattern.exec(source)?.[1];
  if (body === undefined) {
    throw new Error(`handlers_events.go has no ${pattern.source}`);
  }
  return body;
}

const strings = (body: string) =>
  Array.from(body.matchAll(/"([^"]*)"/g), (match) => match[1]);

const values = declared(
  server,
  /var eventValues = map\[string\]\[\]string\{([\s\S]*?)\n\}/,
);
const valuesOf = (key: string) =>
  strings(declared(values, new RegExp(`"${key}":\\s*\\{([^}]*)\\}`)));

const differences = (web: readonly string[], go: string[]) => ({
  onlyWeb: web.filter((name) => !go.includes(name)),
  onlyServer: go.filter((name) => !web.includes(name)),
});
const same = { onlyWeb: [], onlyServer: [] };

describe("analytics lists of the site and the server", () => {
  it("name the same events", () => {
    const names = strings(
      declared(server, /var eventNames = \[\]string\{([^}]*)\}/),
    );
    expect(differences(ANALYTICS_EVENTS, names)).toEqual(same);
  });

  it("restrict the same properties", () => {
    const keys = Array.from(
      values.matchAll(/"(\w+)":\s*\{/g),
      (match) => match[1],
    );
    expect(keys.sort()).toEqual([
      "listType",
      "mediaType",
      "route",
      "surface",
    ]);
  });

  it.each([
    ["route", ANALYTICS_ROUTES],
    ["surface", ANALYTICS_SURFACES],
    ["mediaType", ANALYTICS_MEDIA_TYPES],
    ["listType", ANALYTICS_LIST_TYPES],
  ])("allow the same %s values", (key, web) => {
    expect(differences(web, valuesOf(key))).toEqual(same);
  });
});
