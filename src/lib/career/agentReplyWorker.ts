import { ownsCareerExecution } from "./executionEnvironment";
import { z } from "zod";
import { CAREER_TEXT_CHAT_MODEL_IDS } from "./textChatModelConfig";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { runCareerChatTurn } from "./chatTurn";
import { CareerAgentReplyUnavailable } from "./agentTurnRuntime.server";
import { CareerReplyContinuation } from "./capabilities/runtime";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { processCareerBackgroundRun } from "./background/server";
import { dispatchCareerCheckpoint } from "./agentContinuation";
import { CareerTurnCancelled } from "./turnCancellation.server";

const jobSchema = z.object({
  executionEnvironment: z.string().optional(),
  invocationId: z.string().uuid().optional(),
  assistantModel: z.string().optional(),
  textChatModel: z.enum(CAREER_TEXT_CHAT_MODEL_IDS).optional(),
  userId: z.string().uuid(),
  conversationId: z.string().uuid(),
  sourceMessageId: z.number().int().positive().optional(),
  sourceMessageCursor: z.number().int().nonnegative().optional(),
  replyId: z.string(),
  proactiveContext: z.string().optional(),
  noMessageMarker: z.string().optional(),
  backgroundRunId: z.string().uuid().optional(),
  completionEmailFor: z.string().uuid().optional(),
  harperEvent: z.object({
    kind: z.string(),
    scenario: z.string(),
    channel: z.enum(["web_chat", "email", "voice", "background"]),
    summary: z.string(),
    facts: z.array(z.string()),
    refs: z.array(z.string()).optional(),
    observedAt: z.string().optional(),
    targets: z.array(z.object({ kind: z.string(), id: z.string() })).optional(),
    replyExpected: z.boolean(),
  }).optional(),
  harperEventKey: z.string().optional(),
  guestTurn: z.object({ key: z.string(), notice: z.string().optional() }).optional(),
});

/** Both queue transports resume through the same ownership checks and reply claim. */
export async function processCareerAgentReply(raw: unknown) {
  const job = jobSchema.parse(raw);
  if (!ownsCareerExecution(job.executionEnvironment)) return;
  const admin = getTalentSupabaseAdmin();
  // Someone who is not a member has no conversation: their thread is mail (harper/guestTurn.ts).
  if (job.guestTurn) {
    const { runGuestTurn } = await import("./harper/guestTurn");
    await runGuestTurn({ admin, guestId: job.userId, key: job.guestTurn.key, notice: job.guestTurn.notice });
    return;
  }
  const { data: conversation, error } = await admin.from("talent_conversations")
    .select("id").eq("id", job.conversationId).eq("user_id", job.userId).maybeSingle();
  if (error) throw error;
  if (!conversation) return;
  if (job.completionEmailFor) {
    const { sendCareerCompletionEmail } = await import("./background/replyCompletionEmail");
    return sendCareerCompletionEmail({ admin, userId: job.userId }, job.completionEmailFor);
  }
  if (job.invocationId) {
    const { processCareerInvocation } = await import("./work/invocations");
    return processCareerInvocation({ admin, userId: job.userId, conversationId: job.conversationId }, job.invocationId);
  }
  if (job.backgroundRunId) return processCareerBackgroundRun({ admin, userId: job.userId, conversationId: job.conversationId, runId: job.backgroundRunId });
  if (job.harperEvent && job.harperEventKey) {
    const { executeHarperEventTurn } = await import("./harper/turn");
    const result = await executeHarperEventTurn({
      admin, userId: job.userId, conversationId: job.conversationId,
      event: job.harperEvent as import("./harper/types").HarperEvent, idempotencyKey: job.harperEventKey,
    });
    // A failed turn, or one that found the conversation busy, is retried by the queue.
    if (result.status === "failed" || result.error === "busy") throw new Error(result.error ?? "Harper event turn failed");
    return;
  }
  let source: TalentMessageRow | undefined;
  if (job.sourceMessageId) {
    const result = await admin.from("talent_messages").select("*")
      .eq("id", job.sourceMessageId).eq("user_id", job.userId)
      .eq("conversation_id", job.conversationId).eq("role", "user").maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) return;
    source = result.data as TalentMessageRow;
  }
  try {
    await runCareerChatTurn({
      admin, userId: job.userId, conversationId: job.conversationId, userMessage: null,
      existingSourceMessage: source, agentReplyId: job.replyId, sourceMessageCursor: job.sourceMessageCursor,
      textChatModel: job.textChatModel,
      assistantModel: job.assistantModel,
      proactiveContext: job.proactiveContext, noMessageMarker: job.noMessageMarker,
      // A queued reply keeps the event it was made for.
      ...(job.harperEvent ? { harper: { event: job.harperEvent as import("./harper/types").HarperEvent } } : {}),
      deadlineAt: Date.now() + 1_150_000,
      onAgentCheckpoint: async (checkpoint) => {
        await dispatchCareerCheckpoint({ admin, userId: job.userId, conversationId: job.conversationId, checkpoint });
      },
    });
  } catch (error) {
    if (error instanceof CareerTurnCancelled || error instanceof CareerReplyContinuation || (error instanceof CareerAgentReplyUnavailable && error.completed)) return;
    throw error;
  }
}
