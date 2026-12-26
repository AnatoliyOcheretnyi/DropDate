import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { TitleDetailsIntro } from "../../../../src/features/titleDetails/components/TitleDetailsIntro";
import { TitleDetailsScreen } from "../../../../src/features/titleDetails/screens/TitleDetailsScreen";
import { loadTitle } from "../../../../src/features/titleDetails/server/loadTitle";
import {
  parseTitleParams,
  titleMetadata,
} from "../../../../src/features/titleDetails/server/titleMetadata";

// No loading.tsx above this page: under one, notFound() would answer 200.
type Props = { params: { mediaType: string; id: string } };

async function resolveTitle(params: Props["params"]) {
  const route = parseTitleParams(params);
  if (!route) notFound();

  // A click inside the site arrives as a fetch. It must not wait for the
  // backend: the screen loads its own data.
  if (headers().get("sec-fetch-mode") === "cors") return { route, details: null };

  const result = await loadTitle(route.mediaType, route.id);
  if (result.kind === "notFound") notFound();
  return { route, details: result.kind === "ok" ? result.details : null };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { route, details } = await resolveTitle(params);
  return titleMetadata(route, details);
}

export default async function TitleDetailsPage({ params }: Props) {
  const { details } = await resolveTitle(params);

  return (
    <TitleDetailsScreen
      initialContent={details ? <TitleDetailsIntro details={details} /> : undefined}
    />
  );
}
