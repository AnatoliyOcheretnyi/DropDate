"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AppPageShell } from "../../../widgets/AppPageShell";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";

type Props = {
  eyebrow: string;
  title: string;
  intro: string;
  sections: { heading: string; body: ReactNode }[];
};

export function LegalScreen({ eyebrow, title, intro, sections }: Props) {
  const router = useRouter();
  const { savedCount } = useSavedReleases();

  return (
    <main className="page page--profile">
      <AppPageShell
        active="home"
        savedCount={savedCount}
        onChange={(view) => router.push(view === "saved" ? "/saved" : "/")}
        isSearchOpen={false}
        onSearchToggle={() => router.push("/")}
        onSearchClose={() => undefined}
      >
        <article className="changelog-page legal-page">
          <div className="changelog-hero">
            <p className="eyebrow">{eyebrow}</p>
            <h1>{title}</h1>
            <p>{intro}</p>
          </div>

          <div className="changelog-list">
            {sections.map((section) => (
              <section key={section.heading} className="changelog-card">
                <h2>{section.heading}</h2>
                {section.body}
              </section>
            ))}
          </div>
        </article>
      </AppPageShell>
    </main>
  );
}
