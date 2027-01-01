import { Suspense } from "react";
import Loading from "../_loading";
import { CalendarScreen } from "../../src/features/calendar/screens/CalendarScreen";
import { pageMetadata } from "../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/calendar");

export default function CalendarPage() {
  // The screen reads `?view` from the address.
  return (
    <Suspense fallback={<Loading />}>
      <CalendarScreen />
    </Suspense>
  );
}
