import type { CareerApplicationProgress } from "@/lib/career/applicationProgress/types";
import type {
  CareerHistoryOpportunityFeedback,
  CareerOpportunitySavedStage,
} from "../../../types";

/**
 * Where one opportunity stands, in the person's terms, for the chip at the top of its page (theme B). One page
 * serves every state, so this is the single place that decides which state it is. It reads the same records, in
 * the same order, as the 진행 상황 list (progressStatus.ts): an application that is moving comes before the stage
 * the opportunity was left at, and who applied is said only when a record says it.
 */
export type OpportunityDetailStatus =
  | "recommended"
  | "saved"
  | "preparing"
  | "needs_you"
  | "applied"
  | "in_progress"
  | "offer"
  | "ended"
  | "passed";

/**
 * What the person can do while the application waits on them. reply_in_chat: Harper asked something in the chat.
 * continue_in_chat: nothing moves it (a login browser closed, a run stopped) until the person says to go on there.
 * see_chat: Harper could not submit; why is in the chat.
 */
export type OpportunityDetailNeed =
  | { kind: "answer_form"; formId: number }
  | { kind: "open_browser"; sessionId: string }
  | { kind: "reply_in_chat" }
  | { kind: "continue_in_chat" }
  | { kind: "see_chat" };

export type OpportunityDetailStatusFacts = {
  feedback: CareerHistoryOpportunityFeedback | null;
  /** The stage in effect: the stored one, or the default of the opportunity's type. */
  stage: CareerOpportunitySavedStage;
  /** A Harper connection (the company is Harper's customer), not an outside posting. */
  internal: boolean;
  /** Harper's delegated application for this opportunity in the open conversation, when there is one. */
  application?: Pick<CareerApplicationProgress, "status" | "steps" | "action" | "failure"> | null;
  /** Harper's own submission record for this opportunity, read apart from the conversation: true when it exists. */
  harperSubmitted?: boolean;
  /**
   * Who moved the stage to 지원함, from the newest such record (talent_role_activity.metadata.actor):
   * "harper_submission", "user" or "harper". null while the record, or its actor, is not loaded.
   */
  appliedActor?: string | null;
};

export type OpportunityDetailStatusResult = {
  status: OpportunityDetailStatus;
  /** Who applied. Absent when no record tells. */
  appliedBy?: "harper" | "self";
  need?: OpportunityDetailNeed;
  /** While Harper prepares or waits on the person: which of the three steps the application is on (1 to 3). */
  step?: number;
};

type Application = NonNullable<OpportunityDetailStatusFacts["application"]>;

/** The step the application is on: the first one not finished, counted from 1. */
function applicationStep(application: Application) {
  const index = application.steps.findIndex(
    (step) => step.state !== "done" && step.state !== "skipped"
  );
  return index < 0 ? application.steps.length : index + 1;
}

function applicationNeed(application: Application): OpportunityDetailNeed {
  const action = application.action;
  if (action?.kind === "answer_form") return { kind: "answer_form", formId: action.formId };
  if (action?.kind === "open_browser") return { kind: "open_browser", sessionId: action.sessionId };
  if (action?.kind === "reply_in_chat") return { kind: "reply_in_chat" };
  // A closed login browser and a stopped run go on from the chat, where the person says to.
  return { kind: "continue_in_chat" };
}

/** Harper tried and could not submit. A stop the person asked for, or a closed posting, is not a failure to show. */
const failedToSubmit = (application: Application) =>
  application.status === "failed" &&
  application.failure?.reason !== "stopped" &&
  application.failure?.reason !== "closed";

export function getOpportunityDetailStatus(
  facts: OpportunityDetailStatusFacts
): OpportunityDetailStatusResult {
  const { application, stage } = facts;
  if (facts.feedback === "negative") return { status: "passed" };

  if (application) {
    if (application.status === "needs_you") {
      return {
        status: "needs_you",
        need: applicationNeed(application),
        step: applicationStep(application),
      };
    }
    if (application.status === "running" || application.status === "waiting") {
      return { status: "preparing", step: applicationStep(application) };
    }
    if (failedToSubmit(application) && stage === "saved") {
      return { status: "needs_you", need: { kind: "see_chat" } };
    }
  }
  // Harper's submission counts only while the opportunity has not moved past it.
  if (
    (application?.status === "submitted" || facts.harperSubmitted) &&
    (stage === "saved" || stage === "applied")
  ) {
    return { status: "applied", appliedBy: "harper" };
  }

  if (stage === "closed" || stage === "hidden") return { status: "ended" };
  // Not answered yet: it is still a recommendation, whatever stage its type starts at.
  if (facts.feedback === null) return { status: "recommended" };
  if (stage === "offer") return { status: "offer" };
  if (stage === "connected") {
    // A Harper connection kept for later has not been accepted, so nothing is in progress.
    return { status: facts.internal && facts.feedback === "keep" ? "saved" : "in_progress" };
  }
  if (stage === "applied") {
    if (facts.appliedActor === "harper_submission") return { status: "applied", appliedBy: "harper" };
    if (facts.appliedActor === "user") return { status: "applied", appliedBy: "self" };
    return { status: "applied" };
  }
  return { status: "saved" };
}

type StageChange = {
  kind: string;
  savedStage: CareerOpportunitySavedStage | null;
  createdAt: string;
  /** Not in the opportunity payload yet; read when the server sends it. */
  actor?: unknown;
};

/** Who moved this opportunity to 지원함, from the newest record of that change. null when no record names anyone. */
export function getAppliedActor(activities: readonly StageChange[] | null | undefined) {
  const newest = (activities ?? [])
    .filter((activity) => activity.kind === "saved_stage_changed" && activity.savedStage === "applied")
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))[0];
  return typeof newest?.actor === "string" ? newest.actor : null;
}
