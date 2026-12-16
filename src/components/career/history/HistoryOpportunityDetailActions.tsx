import {
  Archive,
  ArrowRight,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { AnimatedHandshake } from "@/components/ui/animated-handshake";
import { MuteButton } from "@/components/ui/button";
import { useCareerT } from "@/i18n/useCareerT";
import { cn } from "@/lib/utils";
import {
  getInternalOpportunityDecisionAvailability,
  isInternalRoleCandidateDecisionAvailable,
  type CareerInternalOpportunityDecisionAction,
} from "@/lib/career/internalOpportunityDecision";
import {
  getCareerPositiveActionIcon,
  getCareerPositiveActionLabel,
} from "../opportunityTypeMeta";
import type { CareerHistoryOpportunity } from "../types";
import { isCareerHistoryOpportunityExpired } from "./opportunityPostingStatus";
import { getExternalOpportunityApplyLabel } from "./hiringPost";
import {
  getCareerOpportunityManagementStatus,
  type CareerOpportunityManagementStatus,
} from "./savedOpportunityStatus";

/** Button class shared by every opportunity decision row. */
export const opportunityActionClass =
  "py-2.5 rounded-sm font-normal text-sm truncate";

/**
 * Two-column row for an opportunity's decision buttons. On mobile a lone last
 * button moves to the right column, so the main action sits under the thumb.
 */
export function OpportunityActionGrid({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 items-center gap-2 max-md:[&>button:last-child:nth-child(odd)]:col-start-2",
        className
      )}
    >
      {children}
    </div>
  );
}

/**
 * What the person can do with an opportunity they kept or passed, read from its own records. Theme A's buttons
 * below and theme B's action bar (dots/opportunities/detail) follow the same rules.
 */
export function getHistoryOpportunityActionRules(
  item: CareerHistoryOpportunity
) {
  const isInternal = item.isInternal || item.sourceType === "internal";
  const status = getCareerOpportunityManagementStatus(item);
  const expired =
    isCareerHistoryOpportunityExpired(item) || item.status === "deleted";
  const { canRevert, canStopProcess } =
    getInternalOpportunityDecisionAvailability(item);
  // 보관 or 넘김: out of the way, and able to come back to 저장함.
  const setAside = status === "hidden" || status === "archived";
  return {
    isInternal,
    status,
    expired,
    canRevert,
    canStopProcess,
    /** A Harper connection kept for later still waits for the person's answer. */
    awaitsKeepDecision: isInternal && item.feedback === "keep",
    canAcceptKeep:
      !expired && isInternalRoleCandidateDecisionAvailable(item.status),
    setAside,
    canMarkApplied: status === "saved" || setAside,
    canApply: !isInternal && !expired && (status === "saved" || setAside),
  };
}

export default function HistoryOpportunityDetailActions({
  item,
  pending,
  onApply,
  onSavedStatusChange,
  onKeepDecision,
  onInternalDecisionAction,
}: {
  item: CareerHistoryOpportunity;
  pending: boolean;
  onApply: () => void;
  onSavedStatusChange?: (status: CareerOpportunityManagementStatus) => void;
  onKeepDecision?: (action: "accept" | "decline") => void;
  onInternalDecisionAction?: (
    action: CareerInternalOpportunityDecisionAction
  ) => void;
}) {
  const t = useCareerT();
  // The shared `pending` covers the whole opportunity; this remembers which button started it.
  const [pressed, setPressed] = useState<string | null>(null);
  const pressedPending = (key: string) => pending && pressed === key;
  const {
    isInternal,
    awaitsKeepDecision,
    canAcceptKeep,
    canApply,
    canMarkApplied,
    canRevert,
    canStopProcess,
    setAside,
  } = getHistoryOpportunityActionRules(item);

  if (isInternal) {
    if (awaitsKeepDecision && onKeepDecision) {
      return (
        <div className="space-y-2">
          <OpportunityActionGrid>
            <MuteButton
              disabled={pending}
              pending={pressedPending("decline")}
              className={opportunityActionClass}
              onClick={() => {
                setPressed("decline");
                onKeepDecision("decline");
              }}
            >
              {pressedPending("decline") ? null : (
                <ThumbsDown aria-hidden className="size-3.5" />
              )}
              {t("career.history.keep.decline", "거절")}
            </MuteButton>
            {canAcceptKeep ? (
              <MuteButton
                disabled={pending}
                pending={pressedPending("accept")}
                className={opportunityActionClass}
                variant="primary"
                onClick={() => {
                  setPressed("accept");
                  onKeepDecision("accept");
                }}
              >
                {!pressedPending("accept") &&
                getCareerPositiveActionIcon(item.opportunityType) ? (
                  <AnimatedHandshake className="size-3.5" />
                ) : null}
                {getCareerPositiveActionLabel(item.opportunityType, t)}
              </MuteButton>
            ) : null}
          </OpportunityActionGrid>
        </div>
      );
    }
    if (!onInternalDecisionAction || (!canRevert && !canStopProcess))
      return null;
    return (
      <OpportunityActionGrid>
        {canRevert ? (
          <MuteButton
            disabled={pending}
            className={opportunityActionClass}
            onClick={() => onInternalDecisionAction("revert")}
          >
            <RotateCcw aria-hidden className="size-3.5" />
            {t(
              "career.history.internal_decision_actions.revert",
              "새 기회로 되돌리기"
            )}
          </MuteButton>
        ) : null}
        {canStopProcess ? (
          <MuteButton
            disabled={pending}
            className={opportunityActionClass}
            onClick={() => onInternalDecisionAction("stop_process")}
          >
            {t(
              "career.history.internal_decision_actions.stop",
              "진행 중단하기"
            )}
          </MuteButton>
        ) : null}
      </OpportunityActionGrid>
    );
  }

  if (!onSavedStatusChange && !canApply) return null;

  return (
    <OpportunityActionGrid>
      {onSavedStatusChange ? (
        setAside ? (
          <MuteButton
            disabled={pending}
            pending={pressedPending("saved")}
            className={opportunityActionClass}
            variant="neutral"
            onClick={() => {
              setPressed("saved");
              onSavedStatusChange("saved");
            }}
          >
            {pressedPending("saved") ? null : (
              <ThumbsUp aria-hidden className="size-3.5" />
            )}
            {t(
              "career.common.opportunity_type_meta.external_positive_action",
              "관심 있어요"
            )}
          </MuteButton>
        ) : (
          <MuteButton
            disabled={pending}
            pending={pressedPending("hidden")}
            className={opportunityActionClass}
            onClick={() => {
              setPressed("hidden");
              onSavedStatusChange("hidden");
            }}
          >
            {pressedPending("hidden") ? null : (
              <Archive aria-hidden className="size-3.5" />
            )}
            {t(
              "career.history.saved_opportunity_status.hide_action",
              "보관하기"
            )}
          </MuteButton>
        )
      ) : null}
      {onSavedStatusChange && canMarkApplied ? (
        <MuteButton
          disabled={pending}
          pending={pressedPending("applied")}
          className={opportunityActionClass}
          onClick={() => {
            setPressed("applied");
            onSavedStatusChange("applied");
          }}
        >
          {pressedPending("applied") ? null : (
            <ArrowRight aria-hidden className="size-3.5" />
          )}
          {t(
            "career.history.detail_actions.move_to_applied",
            "지원함으로 이동"
          )}
        </MuteButton>
      ) : null}
      {canApply ? (
        <MuteButton
          disabled={pending}
          className={opportunityActionClass}
          variant="primary"
          onClick={onApply}
        >
          {getExternalOpportunityApplyLabel(item, t)}
        </MuteButton>
      ) : null}
    </OpportunityActionGrid>
  );
}
