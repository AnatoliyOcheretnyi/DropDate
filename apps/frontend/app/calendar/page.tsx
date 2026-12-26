import { CalendarScreen } from "../../src/features/calendar/screens/CalendarScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/calendar");

export default function CalendarPage() {
  return <CalendarScreen />;
}
