import Image from "next/image";
import React from "react";

import type { CareerOpportunityRun } from "@/components/career/types";
import { Tooltips } from "@/components/ui/tooltip";
import { useCareerT } from "@/i18n/useCareerT";
import { canUseCareerDevControls } from "@/lib/internalAccess";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/useAuthStore";
import { useCareerWorkspaceUiStore } from "@/store/useCareerWorkspaceUiStore";

export type ActiveInitialOpportunitySearchStatus = "queued" | "running";

type CareerInitialOpportunitySearchStatusProps = {
  className?: string;
  status: ActiveInitialOpportunitySearchStatus;
  variant: "list" | "home";
};

const SEARCH_LIST_ROW_INDEXES = [0, 1, 2] as const;

export function resolveInitialOpportunitySearchStatus(
  run: CareerOpportunityRun | null
) {
  if (
    !run ||
    run.trigger !== "conversation_completed" ||
    (run.status !== "queued" && run.status !== "running")
  ) {
    return null;
  }
  return run.status;
}

/** A search Harper started on its own: the first one after signup, or a legacy initial run. */
export function useInitialOpportunitySearchStatus(
  run: CareerOpportunityRun | null
): ActiveInitialOpportunitySearchStatus | null {
  const firstSearchInProgress = useCareerWorkspaceUiStore(
    (state) => state.firstSearchInProgress
  );
  const previewOn = useCareerWorkspaceUiStore(
    (state) => state.firstSearchPreview
  );
  const email = useAuthStore((state) => state.user?.email);
  const preview = previewOn && canUseCareerDevControls(email);
  return (
    resolveInitialOpportunitySearchStatus(run) ??
    (firstSearchInProgress || preview ? "running" : null)
  );
}

function SearchFace() {
  return (
    <span
      aria-hidden="true"
      className="relative flex size-6 shrink-0 items-center justify-center"
    >
      <Image alt="" height={14} src="/svgs/face.svg" width={14} />
    </span>
  );
}

function HomeSearchIllustration() {
  return (
    <div
      aria-hidden="true"
      className="relative h-16 w-18 shrink-0 overflow-hidden rounded-2xl bg-neutral-50"
    >
      <div className="absolute inset-y-4 left-8 right-3 flex flex-col justify-between">
        {SEARCH_LIST_ROW_INDEXES.map((index) => (
          <span
            className="career-opportunity-search-list-row block h-[5px] rounded-full bg-neutral-700/30"
            key={index}
          />
        ))}
      </div>
      <span className="career-opportunity-search-list-face absolute left-2 top-2 flex size-7 items-center justify-center rounded-full bg-bg-floating/50">
        <Image alt="" height={21} src="/svgs/face.svg" width={21} />
      </span>
    </div>
  );
}

export function OpportunitySearchSpinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-action/20 border-t-action",
        className
      )}
    />
  );
}

export default function CareerInitialOpportunitySearchStatus({
  className,
  status,
  variant,
}: CareerInitialOpportunitySearchStatusProps) {
  const t = useCareerT();
  const title = t(
    "career.common.career_initial_opportunity_search_status.searching_list_title",
    "추천드릴 기회를 찾고 있어요"
  );
  const homeDetail = t(
    "career.common.career_initial_opportunity_search_status.searching_home_detail",
    "좋은 기회가 보이는 대로 알려드릴게요. 5분 이하로 걸릴 것 같아요. 화면을 닫아도 괜찮아요."
  );

  if (variant === "list") {
    return (
      <section
        aria-live="polite"
        className={cn("mb-2 w-fit max-w-full", className)}
        data-search-status={status}
        role="status"
      >
        <Tooltips side="top" text={homeDetail}>
          <button
            aria-label={`${title}. ${homeDetail}`}
            className="inline-flex max-w-full items-center gap-1.5 border-0 bg-transparent p-0 text-left text-neutral-primary"
            type="button"
          >
            <SearchFace />
            <span className="career-thinking-shimmer-slow text-[13px] font-normal leading-5">
              {title}
            </span>
          </button>
        </Tooltips>
      </section>
    );
  }

  return (
    <section
      aria-live="polite"
      className={cn(
        "career-glass mt-6 w-full px-4 py-5 text-neutral-primary md:px-6",
        className
      )}
      data-search-status={status}
      role="status"
    >
      <div className="flex items-center gap-4 text-left">
        <HomeSearchIllustration />
        <div className="min-w-0 flex-1 break-keep">
          <p className="text-[15px] font-semibold leading-6 md:text-base">
            {t(
              "career.common.career_initial_opportunity_search_status.searching_home_title",
              "추천해드릴 기회를 찾고 있어요"
            )}
          </p>
          <p className="mt-1 text-[13px] leading-5 text-neutral-muted">
            {homeDetail}
          </p>
        </div>
      </div>
    </section>
  );
}
