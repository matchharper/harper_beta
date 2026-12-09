import NewOpportunityCard from "./NewOpportunityCard";
import { CareerMatchingTabs } from "./CareerMatchingList";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Typography } from "@/components/ui/typography";
import { MuteButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import {
  useCareerProfileContext,
  useCareerSidebarContext,
} from "../CareerSidebarContext";
import type { CareerHistoryOpportunity } from "../types";

import { Tooltips } from "@/components/ui/tooltip";
import CareerInitialOpportunitySearchStatus from "../CareerInitialOpportunitySearchStatus";

type OpportunityAction = (item: CareerHistoryOpportunity) => void;

type NewOpportunityListProps = {
  expandedOpportunityId?: string | null;
  /** Shown under the whole list, after its last page. */
  footer?: ReactNode;
  hasMore?: boolean;
  items: readonly CareerHistoryOpportunity[];
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onApply: OpportunityAction;
  onNegative: OpportunityAction;
  onKeep: OpportunityAction;
  onOpenCompanyInfo?: OpportunityAction;
  onOpenLink?: (item: CareerHistoryOpportunity, url: string) => void;
  onPositive: OpportunityAction;
  onToggleOpportunity: OpportunityAction;
  pendingOpportunityIds?: ReadonlySet<string>;
  /** Harper is finding opportunities: shown where the ones it finds will land. */
  searching?: boolean;
  totalCount?: number;
};

export default function NewOpportunityList({
  expandedOpportunityId,
  footer,
  hasMore = false,
  items,
  loadingMore = false,
  onApply,
  onLoadMore,
  onNegative,
  onKeep,
  onOpenCompanyInfo,
  onOpenLink,
  onPositive,
  onToggleOpportunity,
  pendingOpportunityIds,
  searching = false,
  totalCount,
}: NewOpportunityListProps) {
  const t = useCareerT();
  const { talentPreferences } = useCareerProfileContext();
  const { user } = useCareerSidebarContext();
  const showLocalMatchings =
    process.env.NODE_ENV === "development" && Boolean(user?.id);
  const listRef = useRef<HTMLDivElement>(null);
  const expandedItemId = items.find(
    (item) => item.id === expandedOpportunityId
  )?.id;
  useEffect(() => {
    if (!expandedItemId) return;
    const frame = window.requestAnimationFrame(() => {
      const card = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>(
          "[data-opportunity-id]"
        ) ?? []
      ).find((element) => element.dataset.opportunityId === expandedItemId);
      card?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [expandedItemId]);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const sections = useMemo(() => {
    const orderedItems = [...items].sort(
      (a, b) => Date.parse(b.recommendedAt) - Date.parse(a.recommendedAt)
    );
    return [
      {
        kind: "internal",
        items: orderedItems.filter(
          (item) => item.isInternal || item.sourceType === "internal"
        ),
      },
      {
        kind: "external",
        items: orderedItems.filter(
          (item) => !item.isInternal && item.sourceType !== "internal"
        ),
      },
    ];
  }, [items]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore || loadingMore || !onLoadMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMore();
      },
      { rootMargin: "360px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, onLoadMore]);

  return (
    <div
      ref={listRef}
      className="space-y-6 pb-6 [&_[data-opportunity-id]]:scroll-mt-4"
    >
      {sections
        .filter(
          (section) =>
            section.items.length > 0 ||
            (section.kind === "external" && (showLocalMatchings || searching))
        )
        .map((section) => {
          const cards = (
            <div className="space-y-1">
              {searching && section.kind === "external" ? (
                <CareerInitialOpportunitySearchStatus
                  className="mb-0 py-3 md:px-2"
                  status="running"
                  variant="list"
                />
              ) : section.items.length === 0 ? (
                <Typography variant="description" className="py-5">
                  {t(
                    "career.history.new_opportunity_list.no_open_positions",
                    "새로 찾은 기회가 없습니다."
                  )}
                </Typography>
              ) : null}
              {section.items.map((item) => (
                <NewOpportunityCard
                  expanded={expandedOpportunityId === item.id}
                  item={item}
                  key={item.id}
                  onApply={onApply}
                  onNegative={onNegative}
                  onKeep={onKeep}
                  onOpenCompanyInfo={onOpenCompanyInfo}
                  onOpenLink={onOpenLink}
                  onPositive={onPositive}
                  onToggleOpportunity={onToggleOpportunity}
                  pending={Boolean(pendingOpportunityIds?.has(item.id))}
                />
              ))}
            </div>
          );
          return (
            <section key={section.kind} className="space-y-3">
              <div className="space-y-2 md:px-2">
                <Tooltips
                  text={
                    section.kind === "internal"
                      ? t(
                          "career.history.new_opportunity_list.response_description",
                          "저장/거절/연결 요청 등 가능한 모든 추천에 응답을 해주실수록 더 좋은 기회가 전달될 확률이 높아집니다."
                        )
                      : ""
                  }
                >
                  <Typography variant="caption">
                    {section.kind === "internal"
                      ? t(
                          "career.history.new_opportunity_list.needs_response",
                          "답이 필요해요"
                        )
                      : t("career.history.new_opportunity_list.1xg7jj5", "하퍼가 찾은 기회")}
                  </Typography>
                </Tooltips>
              </div>
              {showLocalMatchings && section.kind === "external" && user ? (
                <CareerMatchingTabs
                  userId={user.id}
                  onApply={onApply}
                  onNegative={onNegative}
                  onKeep={onKeep}
                  onOpenCompanyInfo={onOpenCompanyInfo}
                  onOpenLink={onOpenLink}
                  onPositive={onPositive}
                  pendingOpportunityIds={pendingOpportunityIds}
                >
                  {cards}
                </CareerMatchingTabs>
              ) : (
                cards
              )}
            </section>
          );
        })}
      {items.length === 0 && !showLocalMatchings ? (
        <p className="py-5 text-[14px] leading-6 text-neutral-muted">
          {totalCount ? (
            t(
              "career.common.career_history_panel.0s3czqf",
              "저장된 정보를 불러오는 중입니다..."
            )
          ) : (
            <>
              {t(
                "career.history.new_opportunity_list.no_open_positions",
                "새로 찾은 기회가 없습니다."
              )}
              {talentPreferences?.getExternalRecommendation === false ? (
                <span className="mt-2 block">
                  {t(
                    "career.history.new_opportunity_list.external_recommendations_off",
                    "직접 지원 기회 받기가 꺼져 있어요. Harper에게 요청하면 채용 페이지에서 지원할 수 있는 기회도 찾아드려요."
                  )}
                </span>
              ) : null}
            </>
          )}
        </p>
      ) : null}
      {hasMore && onLoadMore ? (
        <div
          className="flex min-h-12 items-center justify-center"
          ref={sentinelRef}
        >
          <MuteButton
            disabled={loadingMore}
            onClick={onLoadMore}
            variant="transparent"
          >
            {loadingMore ? (
              <Loader2 aria-hidden className="size-4 animate-spin" />
            ) : null}
            {t(
              "career.history.opportunity_recommendation_preview.show_more",
              "더보기"
            )}
          </MuteButton>
        </div>
      ) : null}
      {footer}
    </div>
  );
}
