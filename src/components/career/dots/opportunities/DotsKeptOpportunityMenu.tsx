import { ActionDropdownItem } from "@/components/ui/action-dropdown";
import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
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
 * ⋯ on a kept opportunity. 상태 바꾸기 is where the person says what happened outside Harper (they applied
 * themselves, it moved on, it ended); 보관 puts it away. An opportunity that came through Harper offers what its
 * own process allows instead (taking the request back, stopping it).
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
      {canChange ? (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t("career.dots.menu.change_status", "상태 바꾸기")}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="min-w-[168px]">
            {DOTS_SETTABLE_STAGES.map((value) => (
              <ActionDropdownItem
                key={value}
                selected={value === stage}
                onSelect={() => void onStatusChange?.(item, value)}
              >
                {getDotsStageLabel(value, t)}
              </ActionDropdownItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ) : null}
      {canChange && stage !== "hidden" ? (
        <ActionDropdownItem onSelect={() => void onStatusChange?.(item, "hidden")}>
          {getDotsStageLabel("hidden", t)}
        </ActionDropdownItem>
      ) : null}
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
