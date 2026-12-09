export type CareerPendingActionReference =
  | { id: string; kind: "company_request" }
  | { id: string; kind: "internal_fit_question" }
  | { id: string; kind: "internal_opportunity" };

export type CareerOpenablePendingActionReference =
  | CareerPendingActionReference
  | { id: string; kind: "meeting_schedule" };

export type CareerPendingCallAction = {
  callRequest: {
    companyLogoUrl: string | null;
    companyName: string;
    createdAt: string;
    id: string;
    opportunityId: string;
    questions: string[];
    reason: string | null;
    resumePromptNeeded: boolean;
    roleId: string;
    roleTitle: string;
    status: string;
    updatedAt: string;
  };
  id: string;
  kind: "internal_opportunity_call";
};

export type CareerPendingCheckInCallAction = {
  callRequest: {
    createdAt: string;
    id: string;
    status: string;
    updatedAt: string;
  };
  id: string;
  kind: "career_check_in_call";
};

export type CareerPendingCompanyRequestAction = {
  companyLogoUrl: string | null;
  companyName: string;
  expiresAt: string | null;
  id: string;
  kind: "company_request";
  prompt: string;
  requestMode: "question" | "resume";
  resumeRequestToken: string | null;
  roleId: string;
  roleTitle: string;
};

export type CareerPendingFitQuestionAction = {
  id: string;
  kind: "internal_fit_question";
  prompt: string;
};

export type CareerPendingInternalOpportunityAction = {
  companyLogoUrl: string | null;
  companyName: string;
  id: string;
  kind: "internal_opportunity";
  isCompanyIntro?: boolean;
  recommendationSummary: string | null;
  roleId: string;
  roleTitle: string;
};

export type CareerPendingAction =
  | CareerPendingCallAction
  | CareerPendingCheckInCallAction
  | CareerPendingCompanyRequestAction
  | CareerPendingFitQuestionAction
  | CareerPendingInternalOpportunityAction;

/** A 둘러보기 reply card: the composer answers it, and the message carries the card to Harper. */
export type CareerExploreReplyAction = {
  description: string;
  id: string;
  kind: "explore_card";
  surface: "home" | "all";
  title: string;
};

export type CareerComposerPendingAction = Exclude<
  CareerPendingAction,
  CareerPendingCallAction | CareerPendingCheckInCallAction
> | import("./actionItems").CareerHighlightedAction | CareerExploreReplyAction;

export type CareerPendingActionOpenTarget =
  | {
      action: CareerComposerPendingAction;
      type: "composer_pending_action";
    }
  | {
      path: string;
      type: "open_path";
    };

export type CareerReengagementPendingAction =
  | {
      actionKey: string;
      callRequestId: string;
      companyName: string;
      kind: "internal_opportunity_call";
      reason: string | null;
      roleTitle: string;
      status: string;
    }
  | {
      actionKey: string;
      createdAt: string;
      kind: "career_check_in_call";
      status: string;
    }
  | {
      actionKey: string;
      companyName: string;
      kind: "company_request";
      request: string;
      roleTitle: string;
    }
  | {
      actionKey: string;
      companyName: string;
      kind: "internal_opportunity";
      recommendedAt: string;
      recommendationSummary: string | null;
      roleTitle: string;
    }
  | {
      actionKey: string;
      companyName: string;
      kind: "meeting_schedule";
      roleTitle: string;
    }
  | {
      actionKey: string;
      kind: "reevaluation_question";
      question: string;
    }
  | {
      actionKey: string;
      createdAt: string;
      formId: number;
      kind: "application_review_form";
      title: string;
    };

export type CareerReengagementPendingActionsSnapshot = {
  actions: CareerReengagementPendingAction[];
  promptActions: CareerReengagementPendingAction[];
};

export const CAREER_REENGAGEMENT_PROMPT_ACTION_LIMIT = 4;

export function selectCareerReengagementPromptActions(
  actions: CareerReengagementPendingAction[],
  limit = CAREER_REENGAGEMENT_PROMPT_ACTION_LIMIT
) {
  return actions.slice(
    0,
    Math.min(
      CAREER_REENGAGEMENT_PROMPT_ACTION_LIMIT,
      Math.max(0, Math.floor(limit))
    )
  );
}

const PENDING_ACTION_REFERENCE_KINDS = new Set([
  "company_request",
  "internal_fit_question",
  "internal_opportunity",
]);
const OPENABLE_PENDING_ACTION_REFERENCE_KINDS = new Set([
  ...PENDING_ACTION_REFERENCE_KINDS,
  "meeting_schedule",
]);

export function normalizeCareerOpenablePendingActionReference(
  value: unknown
): CareerOpenablePendingActionReference | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id =
    typeof record.id === "string" ? record.id.trim().slice(0, 160) : "";
  const kind =
    typeof record.kind === "string" ? record.kind.trim().slice(0, 80) : "";
  if (!id || !OPENABLE_PENDING_ACTION_REFERENCE_KINDS.has(kind)) return null;
  if (!/^[\p{L}\p{N}._:-]+$/u.test(id)) return null;
  return { id, kind } as CareerOpenablePendingActionReference;
}

export function normalizeCareerPendingActionReference(
  value: unknown
): CareerPendingActionReference | null {
  const reference = normalizeCareerOpenablePendingActionReference(value);
  return reference && PENDING_ACTION_REFERENCE_KINDS.has(reference.kind)
    ? (reference as CareerPendingActionReference)
    : null;
}

export function toCareerPendingActionReference(
  action: Exclude<CareerComposerPendingAction, { kind: "action_item" | "explore_card" }>
): CareerPendingActionReference {
  return { id: action.id, kind: action.kind };
}
