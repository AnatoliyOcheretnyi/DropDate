import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "../src/widgets/SiteHeader";

// Next adds its own noindex to a 404. Without this the root layout's
// "index, follow" stands next to it.
export const metadata: Metadata = { robots: null };

export default function NotFound() {
  return (
    <main className="page">
      <SiteHeader />
      <div className="route-state">
        <p className="eyebrow">404</p>
        <h1>Такої сторінки немає</h1>
        <p>Можливо, посилання застаріло або сторінку було переміщено.</p>
        <Link href="/" className="primary">
          На головну
        </Link>
      </div>
    </main>
  );
}
