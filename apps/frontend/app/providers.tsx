"use client";

import { Suspense, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "../src/shared/state/auth";
import { queryClientForRender } from "../src/shared/api/queryClient";
import { ColdStartOverlay } from "../src/widgets/ColdStartOverlay";
import { AchievementUnlockOverlay } from "../src/widgets/AchievementUnlockOverlay";
import { AnalyticsReporter } from "../src/shared/ui/AnalyticsReporter";
import { SavedSyncNotice } from "../src/features/saved/components/SavedSyncNotice";
import { GuestSaveNotice } from "../src/features/saved/components/GuestSaveNotice";
import { BackToTop } from "../src/shared/ui/BackToTop";
import { OfflineNotice } from "../src/shared/ui/OfflineNotice";
import { ServiceWorkerRegistration } from "../src/shared/ui/ServiceWorkerRegistration";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(queryClientForRender);

  return (
    <QueryClientProvider client={queryClient}>
      <Suspense fallback={null}>
        <AnalyticsReporter />
      </Suspense>
      <OfflineNotice />
      <ServiceWorkerRegistration />
      <BackToTop />
      <AuthProvider>
        {children}
        <div className="saved-notices">
          <SavedSyncNotice />
          <GuestSaveNotice />
        </div>
      </AuthProvider>
      <ColdStartOverlay />
      <AchievementUnlockOverlay />
    </QueryClientProvider>
  );
}
