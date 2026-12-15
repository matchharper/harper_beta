import type { useCareerT } from "@/i18n/useCareerT";
import { getDotsStageLabel } from "../labels";
import type { OpportunityDetailStatus } from "./opportunityDetailStatus";

type CareerT = ReturnType<typeof useCareerT>;

/**
 * Where an opportunity stands, for the chip on its own page. A state that is a stage reads the stage's word
 * (getDotsStageLabel), so the page, the lists and the 상태 바꾸기 menu never name one thing two ways.
 */
export function getDetailStatusLabel(status: OpportunityDetailStatus, t: CareerT) {
  switch (status) {
    case "recommended":
      return t("career.dots.detail.status.recommended", "추천받음");
    case "saved":
      return getDotsStageLabel("saved", t);
    case "preparing":
      return t("career.dots.detail.status.preparing", "Harper가 준비 중");
    case "needs_you":
      return t("career.dots.detail.status.needs_you", "확인이 필요해요");
    case "applied":
      return getDotsStageLabel("applied", t);
    case "in_progress":
      return getDotsStageLabel("connected", t);
    case "offer":
      return getDotsStageLabel("offer", t);
    case "ended":
      return getDotsStageLabel("closed", t);
    case "passed":
      return t("career.dots.passed.status", "넘김");
  }
}
