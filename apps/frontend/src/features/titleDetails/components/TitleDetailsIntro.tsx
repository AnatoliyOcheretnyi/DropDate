import type { Details } from "../../../shared/lib/release";
import { titleDate, titleYear } from "../server/titleMetadata";

/** Server-rendered words of a title, shown until the screen has its own data. */
export function TitleDetailsIntro({ details }: { details: Details }) {
  const year = titleYear(details);
  const date = titleDate(details);

  return (
    <section className="details-hero">
      <div className="details-inner">
        <div className="details-layout">
          <div className="details-headline">
            <div className="details-main">
              {year ? (
                <div className="details-kicker">
                  <span>{year}</span>
                </div>
              ) : null}
              <h1>{details.title}</h1>
              {details.overview ? <p className="details-overview">{details.overview}</p> : null}
              {date ? (
                <p className="details-facts">
                  {date.label}: {date.date}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
