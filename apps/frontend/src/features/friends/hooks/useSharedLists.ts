import { useQuery } from "@tanstack/react-query";
import { fetchWithAuth, useAuth } from "../../../shared/state/auth";

type SharedList = {
  ID: string;
  Name: string;
  Visibility: string;
  ItemCount: number;
  MemberCount: number;
  ShareToken: string;
};

export function useSharedLists() {
  const { user, accessToken } = useAuth();
  return useQuery({
    queryKey: ["shared-lists", user?.id],
    enabled: Boolean(user && accessToken),
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth("/api/social/lists", { signal }, user?.id);
      if (!response.ok) throw new Error("Не вдалося завантажити списки");
      const payload = await response.json();
      return (payload.items ?? []) as SharedList[];
    },
  });
}
