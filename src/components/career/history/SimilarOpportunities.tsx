import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCareerCompanyFollowContext } from "@/components/career/CareerSidebarContext";
import { useCareerApi } from "@/hooks/career/useCareerApi";
import { useCareerLogEvent } from "@/hooks/career/useCareerLogEvent";
import { useCareerT } from "@/i18n/useCareerT";
import { useMessages } from "@/i18n/useMessage";
import type { SimilarOpportunity } from "@/lib/career/similarOpportunities.server";
import { useCareerDotsSkin } from "../dots/CareerDotsSkin";
import { DetailHeading } from "../dots/opportunities/detail/DetailParts";
import type { CareerHistoryOpportunity } from "../types";
import CareerOpportunityPreviewCard from "./CareerOpportunityPreviewCard";
import { OpportunityCardsSkeleton } from "./OpportunitySkeletons";
import { postingDetailQueryKey } from "./postingDetail";

/** Starts loading as soon as a detail opens, so the list is ready by the time the person reaches it. */
export function useSimilarOpportunities(
  item: CareerHistoryOpportunity,
  enabled = true
) {
  const { locale } = useMessages();
  const { user } = useCareerCompanyFollowContext();
  const { fetchWithAuth } = useCareerApi();
  const kind = item.targetKind === "company" ? "company" : "role";
  return useQuery({
    queryKey: ["career-similar-opportunities", user?.id, item.roleId, kind, locale],
    enabled: enabled && Boolean(user && item.roleId),
    // The scored options behind this list change only when Harper searches again.
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }): Promise<SimilarOpportunity[]> => {
      const params = new URLSearchParams({ id: item.roleId, kind, locale });
      const response = await fetchWithAuth(
        `/api/talent/opportunities/similar?${params}`,
        { signal }
      );
      if (!response.ok) throw new Error("Failed to load similar opportunities");
      return (await response.json()).items ?? [];
    },
  });
}

/** Options of the same kind (postings, or companies) already scored for this person in the same search, closest company first. */
export default function SimilarOpportunities({
  item,
  onOpen,
}: {
  item: CareerHistoryOpportunity;
  onOpen: (item: CareerHistoryOpportunity) => void;
}) {
  const t = useCareerT();
  const { locale } = useMessages();
  const { user } = useCareerCompanyFollowContext();
  const logCareerEvent = useCareerLogEvent();
  const queryClient = useQueryClient();
  // Theme B's opportunity page draws it as its last section: the same heading as the others, no rule above.
  const dots = useCareerDotsSkin();
  const query = useSimilarOpportunities(item);
  const items = query.data ?? [];
  if (!query.isPending && !query.isError && items.length === 0) return null;
  const title = t("career.history.similar.title", "비슷한 기회");

  return (
    <section
      className={
        dots
          ? "mt-9 motion-safe:animate-dots-rise"
          : "mt-10 border-t border-neutral-1000-a05 pt-6"
      }
    >
      {dots ? (
        // The cards under it have an edge of their own: 6px further than a section's text would be.
        <DetailHeading className="mb-4">{title}</DetailHeading>
      ) : (
        <h2 className="mb-4 text-[16px] font-medium">{title}</h2>
      )}
      {query.isPending ? (
        <OpportunityCardsSkeleton />
      ) : query.isError ? (
        <p role="alert" className="text-sm text-critical">
          {t("career.company.jobs.load_failed", "포지션을 불러오지 못했어요.")}
        </p>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          {items.map((similar) => (
            <div key={similar.opportunity.roleId} className="min-w-0">
              <CareerOpportunityPreviewCard
                item={similar.opportunity}
                className="w-full"
                onActivate={() => {
                  logCareerEvent(
                    "click_similar_opportunity_open_detail",
                    similar.opportunity.targetKind === "company"
                      ? { companyWorkspaceId: similar.opportunity.roleId, fromRoleId: item.roleId }
                      : { roleId: similar.opportunity.roleId, fromRoleId: item.roleId }
                  );
                  // The page opens with what this card already holds.
                  if (similar.opportunity.targetKind !== "company")
                    queryClient.setQueryData(
                      postingDetailQueryKey(user?.id, similar.opportunity.roleId, locale),
                      similar.opportunity
                    );
                  onOpen(similar.opportunity);
                }}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
