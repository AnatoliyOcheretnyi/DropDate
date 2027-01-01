"use client";

import Link from "next/link";
import { copy } from "../shared/lib/strings";
import { BrandMark } from "../shared/ui/BrandMark";
import { useBrowserValue } from "../shared/hooks/useBrowserValue";

type LinkColumn = {
  title: string;
  links: { href: string; label: string }[];
};

// Only routes that exist are linked: a footer full of dead ends is worse than a
// short one. The design's "API" entry has no page yet and is therefore absent
// rather than pointing at a 404.
const COLUMNS: LinkColumn[] = [
  {
    title: "Продукт",
    links: [
      { href: "/calendar", label: "Премʼєри" },
      { href: "/mood", label: "Підбір за настроєм" },
      { href: "/world", label: "Світ кіно" },
      { href: "/games/battle", label: "Кінодуель" },
      { href: "/saved", label: "Мій список" },
    ],
  },
  {
    title: "Каталог",
    links: [
      { href: "/search?query=", label: "Пошук" },
      { href: "/games", label: "Ігрова зала" },
      { href: "/bridge", label: "Культурний міст" },
    ],
  },
  {
    title: "Про нас",
    links: [
      { href: "/changelog", label: "Що нового" },
      { href: "/friends", label: "Друзі" },
      { href: "/profile", label: "Профіль" },
    ],
  },
  {
    title: "Документи й допомога",
    links: [
      { href: "/privacy", label: "Приватність" },
      { href: "/terms", label: "Умови" },
      { href: "/support", label: "Підтримка" },
      { href: "/account/delete", label: "Видалення акаунта" },
    ],
  },
];

const currentYear = () => new Date().getFullYear();

export function Footer() {
  const year = useBrowserValue(currentYear);

  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="footer-top">
          <div className="footer-brand">
            <div className="footer-brand__mark">
              <span className="brand-mark">
                <BrandMark className="brand-logo" size={44} />
              </span>
              <strong>{copy.appName}</strong>
            </div>
            <p className="footer-brand__tagline">
              Дата наступного релізу в один клік. Без спойлерів і зайвого шуму.
            </p>
          </div>

          {COLUMNS.map((column) => (
            <nav key={column.title} className="footer-column" aria-label={column.title}>
              <strong className="footer-column__title">{column.title}</strong>
              {column.links.map((link) => (
                <Link key={link.href} href={link.href} className="footer-column__link">
                  {link.label}
                </Link>
              ))}
            </nav>
          ))}
        </div>

        <div className="footer-bottom">
          <span className="footer-year">
            {year === null ? `© ${copy.appName}` : `© ${year} ${copy.appName}`}
          </span>
        </div>
      </div>
    </footer>
  );
}
