import type { MetadataRoute } from "next";

import { siteDescription, siteTitle, siteUrl } from "./site";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: siteTitle,
    short_name: "DropDate",
    description: siteDescription,
    start_url: siteUrl,
    scope: siteUrl,
    display: "standalone",
    background_color: "#0b1f1a",
    theme_color: "#0b1f1a",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml"
      },
      {
        src: "/apple-touch-icon.svg",
        sizes: "any",
        type: "image/svg+xml"
      }
    ]
  };
}
