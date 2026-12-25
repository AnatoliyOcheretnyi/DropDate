import { FriendsActivityScreen } from "../../../src/features/friends/screens/FriendsActivityScreen";

export default function Page({
  searchParams,
}: {
  searchParams: { tab?: string };
}) {
  return (
    <FriendsActivityScreen
      key={searchParams.tab}
      initialTab={searchParams.tab === "lists" ? "lists" : "activity"}
    />
  );
}
