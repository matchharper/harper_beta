import { useMemo, useState } from "react";
import { useCareerActionItems } from "@/hooks/career/useCareerActionItems";
import { useCareerContentSuggestions } from "@/hooks/career/useCareerContentSuggestions";
import { useCareerMobileHistoryOpportunities } from "@/hooks/career/useCareerMobileHistoryOpportunities";
import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";
import type { CareerBackgroundWork } from "@/lib/career/backgroundWork/types";
import { buildHarperActivity, groupHarperActivityByDay } from "@/lib/career/harperActivity";
import { useCareerHistoryContext, useCareerProfileContext } from "../../CareerSidebarContext";

/**
 * What the 활동 list is built from, read where the client already keeps each thing: the opportunity lists, the
 * conversation's applications and background work, the to-do cards, the things to read, and the documents.
 * Opportunities come a page at a time per list, so this reads each list's first page and offers the next ones;
 * a day's recommendations count what has been read so far.
 */
export function useHarperActivity({
  applications,
  works,
}: {
  applications: CareerApplicationProgress[];
  works: CareerBackgroundWork[];
}) {
  const history = useCareerHistoryContext();
  const { talentDocuments } = useCareerProfileContext();
  const actions = useCareerActionItems();
  const content = useCareerContentSuggestions();
  const historyArgs = {
    historyUpdateError: history.historyUpdateError,
    historyLoading: history.historyLoading,
    historyOpportunities: history.historyOpportunities,
    historyOpportunityCounts: history.historyOpportunityCounts,
    onLoadMoreHistoryOpportunities: history.onLoadMoreHistoryOpportunities,
    onLoadSavedStageHistoryOpportunityPages: history.onLoadSavedStageHistoryOpportunityPages,
    getHistoryOpportunityPageFilterState: history.getHistoryOpportunityPageFilterState,
  };
  // Every list an opportunity can be in: a recommendation stays Harper's whether the person saved or passed on it.
  const recommended = useCareerMobileHistoryOpportunities({ ...historyArgs, activeTab: "new" });
  const saved = useCareerMobileHistoryOpportunities({ ...historyArgs, activeTab: "saved" });
  const progress = useCareerMobileHistoryOpportunities({ ...historyArgs, activeTab: "applied" });
  const ended = useCareerMobileHistoryOpportunities({ ...historyArgs, activeTab: "hidden" });
  const passed = useCareerMobileHistoryOpportunities({ ...historyArgs, activeTab: "archived" });
  const lists = [recommended, saved, progress, ended, passed];
  const failed = Boolean(history.historyUpdateError);
  const reading = !failed && lists.some((list) => list.isLoading);
  // The first pages arrive together; after that the list stays in view while a later page or a refresh loads.
  const [firstRead, setFirstRead] = useState(false);
  if (!firstRead && !reading) setFirstRead(true);
  const opportunities = history.historyOpportunities;
  const actionItems = actions.data;
  const contentSuggestions = content.data;
  const days = useMemo(
    () =>
      groupHarperActivityByDay(
        buildHarperActivity({
          opportunities,
          applications,
          backgroundWorks: works,
          actionItems,
          contentSuggestions,
          documents: talentDocuments,
        })
      ),
    [opportunities, applications, works, actionItems, contentSuggestions, talentDocuments]
  );

  return {
    days,
    opportunities,
    loading: !firstRead,
    error: failed ? history.historyUpdateError : "",
    retry: () => void history.onRefreshHistoryOpportunities(),
    more: {
      available: !failed && lists.some((list) => list.hasMore),
      loading: reading,
      load: () => {
        for (const list of lists) list.loadMore();
      },
    },
    markContentOpened: (id: string) => content.react(id, "opened"),
  };
}
