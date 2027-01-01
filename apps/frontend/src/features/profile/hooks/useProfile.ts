"use client";

import { useRouter } from "next/navigation";
import { useSavedReleases } from "../../saved/hooks/useSavedReleases";
import { useAuth } from "../../../shared/state/auth";

export function useProfile() {
  const router = useRouter();
  const { user, logout, isLoading: authLoading } = useAuth();
  const { saved, savedCount } = useSavedReleases();

  const handleLogout = async () => {
    if (await logout()) router.push("/");
  };

  const initials = user?.email ? user.email.slice(0, 2).toUpperCase() : "DD";

  return {
    authLoading,
    handleLogout,
    initials,
    saved,
    savedCount,
    user,
  };
}
