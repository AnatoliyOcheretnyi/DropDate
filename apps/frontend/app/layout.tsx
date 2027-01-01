import type { Metadata, Viewport } from "next";
import { Manrope, Rubik } from "next/font/google";
import "./globals.css";
import { Footer } from "../src/widgets/Footer";
import { Providers } from "./providers";
import { siteDescription, siteTitle, siteUrl } from "./site";

const manrope = Manrope({
  subsets: ["latin", "cyrillic"],
  variable: "--font-body",
});
const rubik = Rubik({
  subsets: ["latin", "cyrillic"],
  variable: "--font-display",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Without it the iPhone bottom inset reads as zero.
  viewportFit: "cover",
  themeColor: "#0b1f1a",
  colorScheme: "dark"
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: siteTitle,
    template: "%s — DropDate"
  },
  description: siteDescription,
  applicationName: "DropDate",
  category: "entertainment",
  keywords: [
    "DropDate",
    "дата релізу",
    "серіали",
    "фільми",
    "наступний реліз",
    "коли вийде серія"
  ],
  alternates: {
    canonical: "./"
  },
  manifest: "/manifest.webmanifest",
  // The bare mark has a transparent ground, so it cannot serve as a favicon on
  // light browser chrome. Tabs and home screens get the tile; app/icon.png is
  // picked up by Next's file convention for the raster fallback.
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon.png", type: "image/png", sizes: "512x512" }
    ],
    shortcut: "/icon.svg",
    apple: "/apple-touch-icon.svg"
  },
  openGraph: {
    type: "website",
    locale: "uk_UA",
    siteName: "DropDate",
    title: siteTitle,
    description: siteDescription
  },
  twitter: {
    card: "summary_large_image",
    title: siteTitle,
    description: siteDescription
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1
    }
  }
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="uk">
      <body className={`${manrope.variable} ${rubik.variable}`}>
        <Providers>{children}</Providers>
        <Footer />
      </body>
    </html>
  );
}
