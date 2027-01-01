"use client";

import { useRouter } from "next/navigation";
import { AppPageShell } from "../../../widgets/AppPageShell";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { changelogEntries } from "../data/releases";

const OPEN_BY_DEFAULT_COUNT = 3;

export function ChangelogScreen() {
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
        <section className="changelog-page">
          <div className="changelog-hero">
            <p className="eyebrow">Оновлення DropDate</p>
            <h1>Що нового</h1>
            <p>
              Тут зібрано, що змінилося на сайті DropDate — лише те, що
              помітно для тебе.
            </p>
          </div>

          <div className="changelog-list">
            {changelogEntries.map((entry, index) => {
              const items = [...entry.frontend, ...entry.backend];
              const isOpenByDefault = index < OPEN_BY_DEFAULT_COUNT;

              return (
                <details
                  key={entry.version}
                  className="changelog-card"
                  open={isOpenByDefault}
                >
                  <summary className="changelog-card__summary-toggle">
                    <div className="changelog-card__head">
                      <p className="changelog-card__date">{entry.releasedAt}</p>
                      <h2>{entry.title}</h2>
                      <span className="changelog-card__version">
                        {entry.version}
                      </span>
                    </div>
                    <span
                      className="changelog-card__chevron"
                      aria-hidden="true"
                    />
                  </summary>

                  <div className="changelog-card__body">
                    <p className="changelog-card__summary">{entry.summary}</p>

                    {items.length > 0 ? (
                      <ul className="changelog-card__items">
                        {items.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </details>
              );
            })}
          </div>
        </section>
      </AppPageShell>
    </main>
  );
}
