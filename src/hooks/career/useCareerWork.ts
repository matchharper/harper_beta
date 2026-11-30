import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { useCareerApi } from "./useCareerApi";
import { CAREER_JOURNAL_KEY, CAREER_SCHEDULES_KEY } from "./careerWorkKeys";
import { useCareerSidebarContext } from "@/components/career/CareerSidebarContext";
import type { CareerSchedule } from "@/lib/career/schedules/server";
import type { JournalListEntry } from "@/lib/career/workspace/adapters/journal";

/**
 * The work list's data: saved schedules and the nightly review's journal. Both live in the query
 * cache under the keys below, so the chat card, the right panel and `/career/me` share one copy,
 * and finished work refreshes them where it refreshes the other projections (useCareerOpenForms).
 */
export { CAREER_JOURNAL_KEY, CAREER_SCHEDULES_KEY };

type SchedulePage = { schedules: CareerSchedule[]; total: number | null; nextOffset: number | null };
type JournalPage = { entries: JournalListEntry[]; total: number | null; nextOffset: number | null };
export type ScheduleAction = "pause" | "resume" | "cancel";

export function useCareerSchedulesQuery() {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  return useInfiniteQuery({
    queryKey: [CAREER_SCHEDULES_KEY, user?.id],
    enabled: Boolean(user?.id),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<SchedulePage> => {
      const response = await fetchWithAuth(
        `/api/talent/career-schedules${pageParam ? `?offset=${pageParam}` : ""}`
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Schedules unavailable");
      return payload;
    },
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
}

/** One schedule with what the person said when asking for it (only the single read has it). */
export function useCareerScheduleDetail(scheduleId: string | null) {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  return useQuery({
    queryKey: [CAREER_SCHEDULES_KEY, user?.id, "detail", scheduleId],
    enabled: Boolean(user?.id && scheduleId),
    queryFn: async (): Promise<CareerSchedule> => {
      const response = await fetchWithAuth(
        `/api/talent/career-schedules?id=${encodeURIComponent(scheduleId!)}`
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Schedule unavailable");
      return payload.schedule;
    },
  });
}

export function useCareerScheduleAction() {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  const queryClient = useQueryClient();
  const listKey = [CAREER_SCHEDULES_KEY, user?.id];
  return useMutation({
    mutationFn: async ({ item, action }: { item: CareerSchedule; action: ScheduleAction }) => {
      const response = await fetchWithAuth("/api/talent/career-schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: crypto.randomUUID(),
          action,
          expected_revision: item.revision,
          schedule_id: item.id,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Schedule unchanged");
      return payload.schedule as CareerSchedule;
    },
    // The switch moves at once; the saved rows replace it when the request settles.
    onMutate: async ({ item, action }) => {
      if (action === "cancel") return;
      await queryClient.cancelQueries({ queryKey: listKey });
      queryClient.setQueryData<InfiniteData<SchedulePage>>(listKey, (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            schedules: page.schedules.map((row) =>
              row.id === item.id ? { ...row, status: action === "pause" ? "paused" : "active" } : row
            ),
          })),
        }
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: listKey }),
  });
}

export function useCareerJournalQuery() {
  const { user } = useCareerSidebarContext();
  const { fetchWithAuth } = useCareerApi();
  return useInfiniteQuery({
    queryKey: [CAREER_JOURNAL_KEY, user?.id],
    enabled: Boolean(user?.id),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<JournalPage> => {
      const response = await fetchWithAuth(
        `/api/talent/career-journal${pageParam ? `?offset=${pageParam}` : ""}`
      );
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Journal unavailable");
      return payload;
    },
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
}
