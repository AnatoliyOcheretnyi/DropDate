import { SharedListScreen } from "../../../../src/features/friends/screens/SharedListScreen";

export default function Page({ params }: { params: { listId: string } }) {
  return <SharedListScreen listId={params.listId} />;
}
