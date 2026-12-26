import { Suspense } from "react";
import { PeopleGameScreen } from "../../../src/features/games/screens/PeopleGameScreen";
import { pageMetadata } from "../../../src/shared/lib/pageMetadata";

export const metadata = pageMetadata("/games/people");

export default function PeopleGamePage() { return <Suspense><PeopleGameScreen /></Suspense>; }
