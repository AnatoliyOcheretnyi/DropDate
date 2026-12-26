import type { Metadata } from "next";

/**
 * For pages that show one person's data or search results. They stay allowed in
 * robots.txt: a crawler has to open a page to read its noindex.
 */
export const noindexMetadata: Metadata = {
  robots: { index: false, follow: true },
};
