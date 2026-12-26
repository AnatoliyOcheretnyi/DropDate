import { BridgeScreen } from "../../src/features/bridge/BridgeScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/bridge");

export default function BridgePage() {
  return <BridgeScreen />;
}
