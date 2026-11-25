/**
 * Runs Harper for one event outside a user message: first contact, onboarding deferred,
 * and the other separate calls that now fold into Harper
 * (src/lib/ops/careerLlmMap/redesign.json `aux` with fate "folded").
 *
 * The event is the turn's input; Harper writes its reply through the ordinary chat turn.
 * One idempotency key makes at most one reply: the reply carries the key in its payload,
 * and the queued path also uses it as the reply id.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import type { HarperEvent } from "./types";

export type HarperEventTurnArgs = {
  admin: TalentAdminClient;
  userId: string;
  conversationId: string;
  event: HarperEvent;
  /** A stable key so the same event never produces two turns. */
  idempotencyKey: string;
  /** Wait for the reply (chat/email first contact) or only enqueue it (background). */
  mode: "await" | "enqueue";
};

export type HarperEventTurnResult = {
  status: "completed" | "queued" | "skipped" | "failed";
  replyMessageId?: number | null;
  replyText?: string | null;
  error?: string;
};

/** Payload key on the reply Harper wrote for an event. */
export const HARPER_EVENT_KEY = "harperEventKey";

export function harperEventReplyId(idempotencyKey: string) {
  return `harper-event:${idempotencyKey}`;
}

async function findEventReply(admin: TalentAdminClient, userId: string, conversationId: string, key: string) {
  const { data, error } = await admin.from("talent_messages").select("id,content")
    .eq("user_id", userId).eq("conversation_id", conversationId).eq("role", "assistant")
    .eq(`payload->>${HARPER_EVENT_KEY}`, key)
    .order("id", { ascending: true }).limit(1).maybeSingle();
  if (error) throw error;
  return data as Pick<TalentMessageRow, "id" | "content"> | null;
}

/** Runs the turn now; the queue worker calls this for the enqueued path too. */
export async function executeHarperEventTurn(args: Omit<HarperEventTurnArgs, "mode">): Promise<HarperEventTurnResult> {
  const { admin, userId, conversationId, event, idempotencyKey } = args;
  const existing = await findEventReply(admin, userId, conversationId, idempotencyKey);
  if (existing) return { status: "skipped", replyMessageId: Number(existing.id), replyText: existing.content };
  const [{ runCareerChatTurn }, { CareerAgentReplyUnavailable }, { CareerReplyContinuation }, { HARPER_NO_REPLY_MARKER }] = await Promise.all([
    import("../chatTurn"),
    import("../agentReplyError"),
    import("../capabilities/runtime"),
    import("../events/channels"),
  ]);
  try {
    const result = await runCareerChatTurn({
      admin, userId, conversationId, userMessage: null,
      agentReplyId: harperEventReplyId(idempotencyKey),
      channel: event.channel === "voice" ? "voice" : "chat",
      harper: { event },
      assistantMessagePayload: { [HARPER_EVENT_KEY]: idempotencyKey } as TalentMessageRow["payload"],
      ...(event.replyExpected ? {} : { noMessageMarker: HARPER_NO_REPLY_MARKER }),
      // A first contact or a deferral writes to the conversation; it is not a background run.
      deadlineAt: Date.now() + 200_000,
    });
    const reply = result.assistantMessage;
    return {
      status: "completed",
      replyMessageId: reply ? Number(reply.id) : null,
      replyText: reply?.content ?? null,
    };
  } catch (error) {
    // Another reply holds the conversation: the queued path tries again later.
    if (error instanceof CareerAgentReplyUnavailable) return error.completed ? { status: "skipped" } : { status: "queued", error: "busy" };
    if (error instanceof CareerReplyContinuation) return { status: "queued" };
    return { status: "failed", error: error instanceof Error ? error.message : String(error) };
  }
}

export async function runHarperEventTurn(args: HarperEventTurnArgs): Promise<HarperEventTurnResult> {
  if (args.mode === "await") return executeHarperEventTurn(args);
  const { enqueueCareerAgentReply } = await import("../agentReplyQueue");
  await enqueueCareerAgentReply({
    userId: args.userId,
    conversationId: args.conversationId,
    replyId: harperEventReplyId(args.idempotencyKey),
    harperEvent: args.event,
    harperEventKey: args.idempotencyKey,
    // The queue drops a second copy of the same event's job.
    checkpointKey: "initial",
  });
  return { status: "queued" };
}
