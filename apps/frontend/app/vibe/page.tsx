import { VibeScreen } from "../../src/features/vibe/screens/VibeScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/vibe");

export default function VibePage() {
  return <VibeScreen />;
}
