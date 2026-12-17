import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCareerSidebarContext } from "@/components/career/CareerSidebarContext";
import type { CareerContactSettings } from "@/lib/career/accountSubscriptions";
import { useCareerApi } from "./useCareerApi";
import { CAREER_SCHEDULES_KEY } from "./careerWorkKeys";

export type CareerContactChange =
  | { all: boolean }
  | { periodicContact: boolean }
  | { everyDays: number };

/**
 * Harper's periodic run and profile sharing, as account settings and Home show them. Kept under the schedules key, so a
 * pause or resume from the work list refreshes it, and a change here refreshes the work list.
 */
export function useCareerContactSettings() {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  const queryClient = useQueryClient();
  const schedulesKey = [CAREER_SCHEDULES_KEY, user?.id];
  const queryKey = [...schedulesKey, "contact"];
  const query = useQuery({
    queryKey,
    enabled: Boolean(user?.id),
    queryFn: async (): Promise<CareerContactSettings> => {
      const response = await fetchWithAuth("/api/talent/settings/contact");
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error ?? "Contact settings unavailable");
      return payload.contact;
    },
  });
  const mutation = useMutation({
    mutationFn: async (change: CareerContactChange) => {
      const response = await fetchWithAuth("/api/talent/settings/contact", {
        method: "POST",
        body: JSON.stringify({ requestId: crypto.randomUUID(), ...change }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload.error ?? "Contact settings unchanged");
      return payload.contact as CareerContactSettings;
    },
    onSuccess: (contact) => {
      queryClient.setQueryData(queryKey, contact);
      void queryClient.invalidateQueries({ queryKey: schedulesKey });
    },
  });
  return { query, mutation };
}
