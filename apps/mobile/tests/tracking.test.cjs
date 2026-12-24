const { test } = require("node:test");
const assert = require("node:assert/strict");
const { QueryClient } = require("@tanstack/react-query");
const load = require("./load-ts.cjs");

const shared = "../../libs/shared/src";
const strings = load(`${shared}/strings.ts`);
const helpers = load(`${shared}/tracking.ts`, { "./strings": strings });
const keys = load("src/shared/api/queryKeys.ts");
const tracking = load("src/shared/tracking.ts", {
  "../../../../libs/shared/src/tracking": helpers,
  "./api/queryKeys": keys,
});
const errors = load("src/shared/api/errors.ts");
// Objects from another vm context have other prototypes.
const plain = (value) => JSON.parse(JSON.stringify(value));

function api(relative, respond) {
  const calls = [];
  const module = load(relative, {
    "../../../shared/api/client": {
      apiRequest: async (path, options) => {
        calls.push(plain({ path, ...options }));
        return respond();
      },
    },
    "../../../shared/api/errors": errors,
  });
  return { module, calls };
}
const fail = (status) => () => {
  throw new errors.ApiError("failed", status);
};

test("the slider takes all 25 series and tolerates a null list", async () => {
  const items = Array.from({ length: 25 }, (_, i) => ({ tmdbId: i + 1 }));
  const all = api("src/features/home/api/personalHome.ts", () => ({ items }));
  assert.equal((await all.module.getContinueWatching()).length, 25);
  const none = api("src/features/home/api/personalHome.ts", () => ({
    items: null,
  }));
  assert.equal((await none.module.getContinueWatching()).length, 0);
});

test("tracking requests send the expected bodies", async () => {
  const { module, calls } = api("src/features/details/api/episodes.ts", () => ({
    tracking: { inProgress: true },
  }));
  assert.equal((await module.getSeriesTracking(7)).inProgress, true);
  await module.updateSeriesTracking(7, { inProgress: false });
  await module.updateSeriesTracking(7, { seasonNumber: 2, episodeNumber: 5 });
  assert.equal(calls[0].path, "/episodes/tracking?tmdbId=7");
  assert.equal(calls[0].auth, true);
  assert.deepEqual(
    calls.slice(1).map((call) => [call.method, call.path, call.body]),
    [
      ["POST", "/episodes/tracking", { tmdbId: 7, inProgress: false }],
      [
        "POST",
        "/episodes/tracking",
        { tmdbId: 7, seasonNumber: 2, episodeNumber: 5 },
      ],
    ],
  );
});

test("a missing tracking endpoint is null and other failures are errors", async () => {
  const path = "src/features/details/api/episodes.ts";
  assert.equal(await api(path, fail(404)).module.getSeriesTracking(7), null);
  await assert.rejects(api(path, fail(500)).module.getSeriesTracking(7), {
    status: 500,
  });
  await assert.rejects(
    api(path, fail(404)).module.updateSeriesTracking(7, { inProgress: true }),
    { status: 404 },
  );
});

test("user queries are keyed by account", () => {
  const { queryKeys } = keys;
  for (const key of [
    (user) => queryKeys.continueWatching(user),
    (user) => queryKeys.episodeProgress(user, 7),
    (user) => queryKeys.seriesTracking(user, 7),
  ])
    assert.notDeepEqual(plain(key("a")), plain(key("b")));
});

test("a write invalidates progress, tracking and the slider of one user", async () => {
  const { queryKeys } = keys;
  const client = new QueryClient();
  const set = (key) => {
    const own = plain(key);
    client.setQueryData(own, 1);
    return own;
  };
  const touched = [
    set(queryKeys.episodeProgress("a", 7)),
    set(queryKeys.seriesTracking("a", 7)),
    set(queryKeys.continueWatching("a")),
  ];
  const untouched = [
    set(queryKeys.continueWatching("b")),
    set(queryKeys.episodeProgress("b", 7)),
    set(queryKeys.seriesTracking("a", 8)),
  ];
  await tracking.invalidateSeries(client, "a", 7);
  const stale = (key) => client.getQueryState(key).isInvalidated;
  assert.deepEqual(touched.map(stale), [true, true, true]);
  assert.deepEqual(untouched.map(stale), [false, false, false]);
  client.clear();
});

test("notes and the mark action follow availability", () => {
  const { canMarkEpisode, episodeNote } = tracking;
  const text = strings.copy.tracking;
  const now = new Date(2026, 0, 1);
  assert.equal(canMarkEpisode({}), true);
  assert.equal(episodeNote({}, now), text.nextEpisode);
  assert.equal(canMarkEpisode({ availability: "upcoming" }), false);
  assert.equal(
    episodeNote({ availability: "upcoming" }, now),
    text.notReleased,
  );
  assert.equal(
    episodeNote({ availability: "upcoming", airDate: "2026-01-12" }, now),
    text.notReleasedOn("12 січ."),
  );
  assert.equal(canMarkEpisode({ availability: "unknown" }), false);
  assert.equal(
    episodeNote({ availability: "unknown" }, now),
    text.airDateUnknown,
  );
});

test("pickers show the saved position and start at S1E1", () => {
  const seasons = [
    { seasonNumber: 0, episodeCount: 3 },
    { seasonNumber: 1, episodeCount: 8 },
  ];
  assert.deepEqual(plain(tracking.pickerState({}, seasons, null).selected), {
    season: 1,
    episode: 1,
  });
  const unlisted = tracking.pickerState(
    { seasonNumber: 2, episodeNumber: 1 },
    seasons,
    null,
  );
  assert.deepEqual(
    plain(unlisted.options.map((season) => season.seasonNumber)),
    [0, 1, 2],
  );
  assert.equal(unlisted.episodeCount, 1);
});
