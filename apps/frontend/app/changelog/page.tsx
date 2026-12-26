import { ChangelogScreen } from "../../src/features/changelog/screens/ChangelogScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/changelog");

export default function ChangelogPage() {
  return <ChangelogScreen />;
}
