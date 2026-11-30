/**
 * A press on a coaching card's start or end button is the person's own action on that exact
 * activity, so the Harper runtime applies it before the reply and hands the outcome to Harper
 * as a fact. Harper's tools suggest coaching cards (`message`); starting or ending one is the
 * person's choice and never Harper's.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentMessageResponse, TalentMessageRow } from "@/lib/talentOnboarding/models";

type Payload = Record<string, any>;

function cardAction(row: TalentMessageRow) {
  const payload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? row.payload as Payload : {};
  const action = payload.careerInputAction?.coachingActivityAction as Payload | undefined;
  if (!action || (action.action !== "start" && action.action !== "end")) return null;
  const activityMessageId = Number(action.activityMessageId);
  const expectedRevision = Number(action.expectedRevision);
  if (!Number.isSafeInteger(activityMessageId) || !Number.isSafeInteger(expectedRevision)) return null;
  return {
    action: action.action as "start" | "end",
    activityMessageId,
    expectedRevision,
    channel: action.channel === "call" || action.channel === "chat" ? action.channel as "call" | "chat" : null,
  };
}

/** Applies the card choice carried by the latest input row; returns fact lines for the event. */
export async function applyHarperCoachingCardAction(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  rows: readonly TalentMessageRow[];
  responseLocale: string | null;
  scheduleAfter?: (task: () => Promise<void>) => void;
  onArtifactMessage?: (message: TalentMessageResponse) => void;
}): Promise<string[]> {
  const row = [...args.rows].reverse().find(item => item.role === "user" && cardAction(item));
  const choice = row ? cardAction(row) : null;
  if (!row || !choice) return [];
  const { executeTalentTool } = await import("@/lib/talentOnboarding/tools");
  try {
    const result = await executeTalentTool({
      name: "manage_career_coaching_activity",
      input: {
        action: choice.action,
        activityMessageId: choice.activityMessageId,
        expectedRevision: choice.expectedRevision,
        ...(choice.channel ? { channel: choice.channel } : {}),
      },
      context: {
        admin: args.admin,
        conversationId: args.conversationId,
        userId: args.userId,
        // The executor keys the change by this message, so a resumed reply does not apply it twice.
        userMessageId: row.id,
        responseLocale: args.responseLocale,
        scheduleAfter: args.scheduleAfter,
      },
      logging: false,
    }) as Payload;
    const activity = result?.activityMessage?.coachingActivity as Payload | undefined;
    if (result?.activityMessage && args.onArtifactMessage) {
      // The executor returns the card as a chat message response already.
      try { args.onArtifactMessage(result.activityMessage as TalentMessageResponse); } catch { /* display only */ }
    }
    if (result?.ok === true) {
      return [`Their card choice was applied: the coaching activity is now ${String(result.status ?? activity?.status ?? choice.action)}${choice.channel ? ` on ${choice.channel}` : ""} (activity message ${choice.activityMessageId}${activity?.revision != null ? `, revision ${activity.revision}` : ""}).`];
    }
    if (result?.status === "conflict") {
      return ["Their card choice was not applied: the card had changed since it was shown."];
    }
    return [`Their card choice was not applied${result?.error ? `: ${String(result.error)}` : "."}`];
  } catch (error) {
    return [`Their card choice could not be applied: ${error instanceof Error ? error.message : String(error)}.`];
  }
}
