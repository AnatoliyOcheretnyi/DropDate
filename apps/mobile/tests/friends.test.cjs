const assert = require("node:assert/strict");
const test = require("node:test");
const load = require("./load-ts.cjs");

test("a friend request carries the search text and the chosen id", () => {
  let sent;
  const { sendFriendRequest } = load("src/features/friends/api/friends.ts", {
    "../../../shared/api/client": {
      apiRequest: (path, options) => (sent = { path, body: options.body }),
    },
  });

  sendFriendRequest({ query: "noname@example.test", userId: "u1" });

  assert.equal(sent.path, "/friends/requests");
  assert.equal(
    JSON.stringify(sent.body),
    '{"query":"noname@example.test","userId":"u1"}',
  );
});

test("adding a result sends the text the results were found by", () => {
  let sent;
  const { useFriendsScreen } = load(
    "src/features/friends/hooks/useFriendsScreen.ts",
    {
      react: {
        useState: (initial) => [initial === "" ? "edited" : initial, () => {}],
        useEffect: () => {},
      },
      "@tanstack/react-query": {
        useQuery: () => ({}),
        useMutation: () => ({ mutateAsync: (body) => (sent = body) }),
        useQueryClient: () => ({}),
      },
      "../../../shared/api/queryKeys": {
        queryKeys: { friends: [], friendSearch: () => [] },
      },
      "../../../shared/hooks/useDebouncedValue": {
        useDebouncedValue: () => "noname@example.test",
      },
      "../api/friends": {},
    },
  );

  useFriendsScreen().add({ id: "u1", username: "", email: "" });
  assert.equal(
    JSON.stringify(sent),
    '{"query":"noname@example.test","userId":"u1"}',
  );

  useFriendsScreen().add({ id: "u2", username: "ann", email: "" });
  assert.equal(JSON.stringify(sent), '{"query":"ann","userId":"u2"}');
});
