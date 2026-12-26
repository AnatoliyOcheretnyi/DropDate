"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { routeTemplate, track } from "../lib/analytics";

export function AnalyticsReporter() {
  const pathname = usePathname();

  // Only the route pattern: the address holds search text, ids and tokens.
  useEffect(() => {
    track("page_view", { route: routeTemplate(pathname) });
  }, [pathname]);

  return null;
}
