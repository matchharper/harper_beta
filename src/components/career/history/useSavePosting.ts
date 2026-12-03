import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCareerCompanyFollowContext,
  useCareerHistoryContext,
} from "@/components/career/CareerSidebarContext";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useMessages } from "@/i18n/useMessage";
import type { CareerHistoryOpportunity } from "../types";
import { postingDetailQueryKey } from "./postingDetail";

/**
 * Makes a posting one of this person's opportunities, liked (recommendation and like in one save),
 * and returns it with its own id once the history list holds it.
 */
export function useSavePosting() {
  const { locale } = useMessages();
  const { user } = useCareerCompanyFollowContext();
  const { fetchWithAuth } = useCareerApi();
  const { onRefreshHistoryOpportunities } = useCareerHistoryContext();
  const queryClient = useQueryClient();

  return useCallback(
    async (roleId: string) => {
      const response = await fetchWithAuth("/api/talent/opportunities/save", {
        method: "POST",
        body: JSON.stringify({ roleId, locale }),
      });
      const result = await response.json();
      if (!response.ok || !result.opportunity) throw new Error("Save failed");
      const saved = result.opportunity as CareerHistoryOpportunity;
      queryClient.setQueryData(postingDetailQueryKey(user?.id, roleId, locale), saved);
      // The history list must hold it before the apply flow or the saved tab reads it.
      await Promise.allSettled([
        onRefreshHistoryOpportunities(saved.roleId),
        queryClient.invalidateQueries({ queryKey: ["career-company-jobs"] }),
        queryClient.invalidateQueries({ queryKey: ["career-similar-opportunities"] }),
      ]);
      return saved;
    },
    [fetchWithAuth, locale, onRefreshHistoryOpportunities, queryClient, user?.id]
  );
}
