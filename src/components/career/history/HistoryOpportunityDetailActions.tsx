import {
  getInternalOpportunityDecisionAvailability,
  isInternalRoleCandidateDecisionAvailable,
} from "@/lib/career/internalOpportunityDecision";
import type { CareerHistoryOpportunity } from "../types";
import { isCareerHistoryOpportunityExpired } from "./opportunityPostingStatus";
import { getCareerOpportunityManagementStatus } from "./savedOpportunityStatus";

/**
 * What the person can do with an opportunity they kept or passed, read from its own records: the action bar of its
 * page (dots/opportunities/detail) follows these.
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
