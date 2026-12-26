import { AkinatorScreen } from "../../../src/features/akinator/screens/AkinatorScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/akinator");

export default function AkinatorPage() { return <AkinatorScreen />; }
