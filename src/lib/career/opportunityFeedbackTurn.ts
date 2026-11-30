import { CLAUDE_HAIKU_MODEL } from "@/lib/llm/modelConfig";
import {
  buildCareerOpportunityFeedbackFollowUpTurnInstruction,
  CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER,
  isCareerOpportunityFeedbackFollowUpTrigger,
  type CareerOpportunityFeedbackFollowUpTrigger,
} from "@/lib/career/prompts";
import {
  buildOpportunityFeedbackActivitySummary,
  fetchPendingOpportunityFeedbackActivityItems,
  formatOpportunityFeedbackPromptContext,
  type TalentOpportunityFeedbackActivityItem,
} from "@/lib/talentOnboarding/activityEvents";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { fetchTalentSetting, type TalentAdminClient } from "@/lib/talentOnboarding/server";
import {
  fetchTalentOpportunityHistoryByIds,
  type TalentOpportunityHistoryItem,
} from "@/lib/talentOpportunity";
import { buildOpportunityFeedbackEvent } from "@/lib/career/events/builders";
import { isHarperRuntime } from "@/lib/career/harper/runtimeSwitch";
import type { RunCareerChatTurnArgs } from "./chatTurn";
import { CAREER_FEEDBACK_SILENT, formatSavedOpportunityDecision } from "./opportunityFeedbackEvent";

/**
 * A recommendation button is an input of the conversation's single execution,
 * like a chat message: it joins the running turn or waits for the next one.
 * The admitted note carries which recommendation and what kind of follow-up.
 */
export type OpportunityFeedbackInput = {
  recommendationId: string;
  trigger: CareerOpportunityFeedbackFollowUpTrigger;
};

export function readOpportunityFeedbackInput(row: Pick<TalentMessageRow, "payload"> | null | undefined): OpportunityFeedbackInput | null {
  const payload = row?.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
    ? (row.payload as Record<string, unknown>) : null;
  const value = payload?.opportunityFeedback;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { recommendationId, trigger } = value as Record<string, unknown>;
  if (typeof recommendationId !== "string" || !recommendationId || !isCareerOpportunityFeedbackFollowUpTrigger(trigger)) return null;
  return { recommendationId, trigger };
}

function toFeedbackActivityItem(opportunity: TalentOpportunityHistoryItem): TalentOpportunityFeedbackActivityItem | null {
  const action = opportunity.feedback;
  if (action !== "positive" && action !== "negative") return null;
  return {
    action,
    createdAt: opportunity.feedbackAt ?? new Date().toISOString(),
    eventId: `current:${opportunity.id}`,
    fitSummary: opportunity.recommendationSummary,
    hasFeedbackReason: Boolean(opportunity.feedbackReason),
    summary: buildOpportunityFeedbackActivitySummary({
      action,
      feedbackReason: opportunity.feedbackReason,
      opportunity,
    }),
  };
}

/** The saved row replaces its own older pending entry; other pending reactions stay. */
function reactionsWithCurrent(pending: TalentOpportunityFeedbackActivityItem[], current: TalentOpportunityFeedbackActivityItem | null) {
  if (!current) return pending;
  const index = pending.map(item => item.summary).lastIndexOf(current.summary);
  return index < 0 ? [...pending, current] : pending.map((item, at) => at === index ? current : item);
}

const feedbackTurnDependencies = {
  pending: fetchPendingOpportunityFeedbackActivityItems,
  setting: fetchTalentSetting,
  opportunities: fetchTalentOpportunityHistoryByIds,
};

export type OpportunityFeedbackTurnOptions = Pick<RunCareerChatTurnArgs,
  "proactiveContext" | "pendingOpportunityFeedbackContext" | "noMessageMarker" | "assistantModel" |
  "suppressOnboarding" | "usageLabel" | "harper">;

/**
 * Run options for an execution whose every input is a recommendation button.
 * Facts come from the saved recommendation rows, never from the request.
 * Null when any input is something else: then the turn is an ordinary chat turn
 * and the notes are read as action logs among the person's messages.
 */
export async function opportunityFeedbackTurnOptions(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  inputs: readonly TalentMessageRow[];
}, dependencies: Partial<typeof feedbackTurnDependencies> = {}): Promise<OpportunityFeedbackTurnOptions | null> {
  const feedback = args.inputs.map(readOpportunityFeedbackInput);
  if (!feedback.length || feedback.some(input => !input)) return null;
  const latest = feedback.at(-1)!;
  const deps = { ...feedbackTurnDependencies, ...dependencies };
  const [pending, talentSetting] = await Promise.all([
    deps.pending({ admin: args.admin, conversationId: args.conversationId, limit: 10, userId: args.userId }),
    deps.setting({ admin: args.admin, userId: args.userId }),
  ]);
  const [opportunity = null] = await deps.opportunities({
    admin: args.admin,
    ids: [latest.recommendationId],
    locale: talentSetting?.preferred_locale ?? null,
    userId: args.userId,
  });
  const reactions = reactionsWithCurrent(pending, opportunity ? toFeedbackActivityItem(opportunity) : null);
  const feedbackContext = [
    reactions.length ? formatOpportunityFeedbackPromptContext(reactions) : "",
    formatSavedOpportunityDecision(opportunity),
  ].filter(Boolean).join("\n\n");
  const proactiveContext = [buildCareerOpportunityFeedbackFollowUpTurnInstruction({
    preferredLocale: talentSetting?.preferred_locale ?? null, trigger: latest.trigger,
  }), feedbackContext].filter(Boolean).join("\n\n");
  const external = opportunity?.sourceType === "external" ||
    (!opportunity && latest.trigger === CAREER_OPPORTUNITY_FEEDBACK_FOLLOW_UP_TRIGGER.DelayedExternalFeedback);
  return {
    proactiveContext,
    // The reactions are in this turn's own facts; the shared block would repeat them.
    pendingOpportunityFeedbackContext: "",
    noMessageMarker: CAREER_FEEDBACK_SILENT,
    ...(external ? { assistantModel: CLAUDE_HAIKU_MODEL } : {}),
    suppressOnboarding: true,
    usageLabel: "career/chat:opportunity_feedback",
    // Harper runtime: the reaction is an event of facts (which recommendation, the decision, their reason).
    ...(isHarperRuntime()
      ? { harper: { event: buildOpportunityFeedbackEvent({ trigger: latest.trigger, opportunity, reactions }) } }
      : {}),
  };
}
