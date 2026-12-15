import type { useCareerT } from "@/i18n/useCareerT";
import { OpportunityType } from "@/lib/opportunityType";
import { getExternalOpportunityApplyLabel, isCompanyOpportunity, isHiringPostOpportunity } from "../../history/hiringPost";
import type { SavedOpportunityManagementStatus } from "../../history/savedOpportunityStatus";
import { getCareerPositiveActionLabel } from "../../opportunityTypeMeta";
import type { CareerHistoryOpportunity } from "../../types";

type T = ReturnType<typeof useCareerT>;

export type DotsStage = Exclude<SavedOpportunityManagementStatus, "all">;

/**
 * Theme B's words for where a kept opportunity stands. A row's status, the 상태 바꾸기 menu and an opportunity's
 * own page all read these, so one stage never has two names.
 */
export function getDotsStageLabel(stage: DotsStage, t: T) {
  switch (stage) {
    case "saved":
      return t("career.dots.status.saved", "저장함");
    case "applied":
      return t("career.dots.status.applied", "지원함");
    case "connected":
      return t("career.dots.status.in_progress", "진행 중");
    case "offer":
      return t("career.dots.status.offer", "완료");
    case "closed":
      return t("career.dots.status.closed", "종료");
    case "hidden":
      return t("career.dots.status.kept", "보관");
  }
}

/** The stages a person can set by hand, in the order an application moves through them. 보관 is its own menu item. */
export const DOTS_SETTABLE_STAGES = ["saved", "applied", "connected", "offer", "closed"] as const satisfies readonly DotsStage[];

/**
 * The places of theme B's opportunity pages, named the same in the panel bar, the segment and every way back.
 * 추천 holds 추천 (what waits for an answer) and 전체 보기 (everything Harper's searches looked at);
 * 진행 상황 opens 보관, which holds 끝난 기회 (종료 and 보관) and 넘긴 추천.
 */
export const getDotsPlaceLabels = (t: T) => ({
  recommended: t("career.dots.nav.recommended", "추천"),
  fresh: t("career.dots.nav.new_tab", "추천"),
  reviewed: t("career.dots.nav.all_tab", "전체 보기"),
  progress: t("career.dots.nav.progress", "진행 상황"),
  archive: t("career.dots.nav.archive", "보관"),
  ended: t("career.dots.nav.ended", "끝난 기회"),
  passed: t("career.dots.nav.passed", "넘긴 추천"),
});

/** How a row names an opportunity: company and role on one line; the company alone when it was recommended itself. */
export function getDotsOpportunityName(item: Pick<CareerHistoryOpportunity, "companyName" | "targetKind" | "title">) {
  return isCompanyOpportunity(item) || !item.title.trim() || item.title === item.companyName
    ? item.companyName
    : `${item.companyName} · ${item.title}`;
}

/** The one forward action on an opportunity: apply, reach out, or accept what came through Harper. */
export function getDotsForwardLabel(item: CareerHistoryOpportunity, t: T) {
  return item.isInternal || item.sourceType === "internal"
    ? getCareerPositiveActionLabel(item.opportunityType, t)
    : getExternalOpportunityApplyLabel(item, t);
}

/** The menu's link out: a posting, a hiring post, or whatever page a company recommendation points to. */
export function getDotsSourceLinkLabel(item: CareerHistoryOpportunity, t: T) {
  if (isHiringPostOpportunity(item)) return t("career.dots.menu.open_post", "채용 글 열기");
  if (isCompanyOpportunity(item) || item.opportunityType === OpportunityType.Company)
    return t("career.dots.menu.open_source", "원문 열기");
  return t("career.dots.menu.open_posting", "공고 원문 열기");
}
