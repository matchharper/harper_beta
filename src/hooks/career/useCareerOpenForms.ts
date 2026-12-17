import type { CareerMessage } from "@/components/career/types";
import { createContext, useContext, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCareerApi } from "./useCareerApi";
import { CAREER_JOURNAL_KEY, CAREER_SCHEDULES_KEY } from "./careerWorkKeys";
import type { CareerForm } from "@/lib/career/forms/schema";
import type { CareerWorkActivity } from "@/lib/career/work/activity";
import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";
import type { CareerBackgroundWork } from "@/lib/career/backgroundWork/types";

export type CareerOpenFormsSnapshot = {
  completionCursor: string | null;
  forms: CareerForm[];
  latestMessageId: number | null;
  pendingInputMessageIds?: number[];
  hasActiveInputTurn?: boolean;
  pending: number;
  canStop?: boolean;
  retrying?: boolean;
  activities?: CareerWorkActivity[];
  activeInvocationIds?: string[];
  turns?: CareerMessage[];
  /** Delegated applications of this conversation and the step each is at (applicationProgress/build.ts). */
  applications?: CareerApplicationProgress[];
  /** Work Harper runs in the background for this conversation (backgroundWork/server.ts). */
  background?: CareerBackgroundWork[];
};

/** Read-only snapshots for isolated local component previews. */
export const CareerOpenFormsSnapshotContext = createContext<
  CareerOpenFormsSnapshot | undefined
>(undefined);

export function useCareerOpenForms(conversationId?: string | null) {
  const snapshot = useContext(CareerOpenFormsSnapshotContext);
  const { fetchWithAuth } = useCareerApi();
  const queryClient = useQueryClient();
  const lastObserved = useRef<
    | {
        conversationId?: string | null;
        messageId: number | null;
        completionCursor: string | null;
      }
    | undefined
  >(undefined);
  const query = useQuery({
    queryKey: ["career-open-forms", conversationId],
    enabled: Boolean(conversationId) && snapshot === undefined,
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/talent/work?conversationId=${encodeURIComponent(conversationId!)}`
      );
      if (!response.ok) throw new Error("Work status unavailable");
      return (await response.json()) as CareerOpenFormsSnapshot;
    },
    refetchInterval: (query) =>
      query.state.data?.activities?.length || query.state.data?.pendingInputMessageIds?.length ? 1000
        // Background work moves step by step for minutes; every two seconds keeps its window lively without a reply's pace.
        : query.state.data?.background?.some(work => work.status === "running" || work.status === "waiting") ? 2000 : 5000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  useEffect(() => {
    if (snapshot !== undefined || !query.data) return;
    const prior =
      lastObserved.current?.conversationId === conversationId
        ? lastObserved.current
        : undefined;
    const latestMessageId = query.data.latestMessageId;
    // On the first snapshot there is nothing to compare with; the history the page just loaded is current when it
    // already holds the newest message.
    const historyHasLatest =
      !prior &&
      latestMessageId !== null &&
      queryClient
        .getQueriesData<{ pages?: { messages?: { id?: unknown }[] }[] }>({
          queryKey: ["career-message-history", conversationId],
        })
        .some(([, data]) =>
          data?.pages?.some((page) =>
            page.messages?.some(
              (message) => typeof message.id === "number" && message.id >= latestMessageId
            )
          )
        );
    if (
      !historyHasLatest &&
      (latestMessageId !== prior?.messageId ||
        query.data.completionCursor !== prior?.completionCursor)
    ) {
      void queryClient.invalidateQueries(
        { queryKey: ["career-message-history", conversationId] },
        { cancelRefetch: false }
      );
    }
    // Realtime handles recommendation changes while a turn runs. Reconcile the
    // other projections from the durable completion cursor, including silent
    // work that starts and finishes entirely between two polls.
    if (prior && query.data.completionCursor !== prior.completionCursor) {
      for (const key of [
        "career-session",
        "career-history-opportunities",
        "career-history-summary",
        "career-task-progress",
        "career-pending-actions",
        "career-action-items",
        CAREER_SCHEDULES_KEY,
        CAREER_JOURNAL_KEY,
      ]) {
        void queryClient.invalidateQueries(
          { queryKey: [key] },
          { cancelRefetch: false }
        );
      }
    }
    lastObserved.current = {
      conversationId,
      messageId: query.data.latestMessageId,
      completionCursor: query.data.completionCursor,
    };
    // Not on `dataUpdatedAt`: a poll that brings the same status keeps `query.data` and has nothing to reconcile,
    // and reading it here would re-render every part showing this status (rail, chat head, panels) on every poll.
  }, [conversationId, query.data, queryClient, snapshot]);
  return snapshot === undefined
    ? query
    : {
        ...query,
        data: snapshot,
        isPending: false,
        isLoading: false,
        isError: false,
      };
}
