import { ActionDropdownItem } from "@/components/ui/action-dropdown";
import { useCareerT } from "@/i18n/useCareerT";
import {
  getInternalOpportunityDecisionAvailability,
  type CareerInternalOpportunityDecisionAction,
} from "@/lib/career/internalOpportunityDecision";
import {
  canChangeCareerOpportunityManagementStatus,
  getSavedOpportunityManagementStatus,
  type CareerOpportunityManagementStatus,
} from "../../history/savedOpportunityStatus";
import type { CareerHistoryOpportunity } from "../../types";
import { DotsOpportunityMenu } from "./DotsOpportunityMenu";
import { DOTS_SETTABLE_STAGES, getDotsOpportunityName, getDotsStageLabel } from "./labels";

export type DotsKeptOpportunityActions = {
  onStatusChange?: (item: CareerHistoryOpportunity, status: CareerOpportunityManagementStatus) => unknown;
  onInternalDecisionAction?: (
    item: CareerHistoryOpportunity,
    action: CareerInternalOpportunityDecisionAction
  ) => unknown;
  onOpenLink?: (item: CareerHistoryOpportunity, url: string) => unknown;
};

/**
 * ⋯ on a kept opportunity: the stages, right in the menu, where the person says what happened outside Harper (they
 * applied themselves, it moved on, it ended). An opportunity that came through Harper also offers what its own
 * process allows (taking the request back, stopping it). One kept away earlier (hidden) reads as 종료.
 */
export function DotsKeptOpportunityMenu({
  item,
  pending,
  onStatusChange,
  onInternalDecisionAction,
}: DotsKeptOpportunityActions & {
  item: CareerHistoryOpportunity;
  pending: boolean;
}) {
  const t = useCareerT();
  const stage = getSavedOpportunityManagementStatus(item);
  const canChange = Boolean(onStatusChange) && canChangeCareerOpportunityManagementStatus(item);
  const decision = onInternalDecisionAction
    ? getInternalOpportunityDecisionAvailability(item)
    : { canRevert: false, canStopProcess: false };
  const hasStatusItems = canChange || decision.canRevert || decision.canStopProcess;
  if (!hasStatusItems) return null;

  return (
    <DotsOpportunityMenu
      disabled={pending}
      label={t("career.dots.menu.more", "{name} 더 보기", {
        values: { name: getDotsOpportunityName(item) },
      })}
    >
      {canChange
        ? DOTS_SETTABLE_STAGES.map((value) => (
            <ActionDropdownItem
              key={value}
              selected={value === stage || (value === "closed" && stage === "hidden")}
              onSelect={() => void onStatusChange?.(item, value)}
            >
              {getDotsStageLabel(value, t)}
            </ActionDropdownItem>
          ))
        : null}
      {decision.canRevert ? (
        <ActionDropdownItem onSelect={() => void onInternalDecisionAction?.(item, "revert")}>
          {t("career.history.internal_decision_actions.revert", "새 기회로 되돌리기")}
        </ActionDropdownItem>
      ) : null}
      {decision.canStopProcess ? (
        <ActionDropdownItem
          tone="danger"
          onSelect={() => void onInternalDecisionAction?.(item, "stop_process")}
        >
          {t("career.history.internal_decision_actions.stop", "진행 중단하기")}
        </ActionDropdownItem>
      ) : null}
    </DotsOpportunityMenu>
  );
}
