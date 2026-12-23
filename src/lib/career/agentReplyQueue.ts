import { careerExecutionEnvironment } from "./executionEnvironment";
import { send } from "@vercel/queue";
import { scheduleCareerDevelopmentJob } from "./developmentQueue.server";
import { CareerAgentReplyUnavailable } from "./agentReplyError";
import type { CareerTextChatModelId } from "./textChatModelConfig";
export const CAREER_AGENT_REPLY_TOPIC = "career-agent-reply-v1";
export type CareerAgentReplyJob = {
  executionEnvironment?: string;
  invocationId?: string;
  assistantModel?: string;
  textChatModel?: CareerTextChatModelId;
  userId: string;
  conversationId: string;
  sourceMessageId?: number;
  sourceMessageCursor?: number;
  replyId: string;
  proactiveContext?: string;
  noMessageMarker?: string;
  checkpointKey?: string;
  backgroundRunId?: string;
  /** Not a reply: check whether this finished invocation's answer should be emailed. */
  completionEmailFor?: string;
  /** Harper runtime: an event turn (harper/turn.ts) and its idempotency key. */
  harperEvent?: import("./harper/types").HarperEvent;
  harperEventKey?: string;
  /**
   * Not a member's reply: Harper's turn with someone who is not a member (harper/guestTurn.ts). `userId` and
   * `conversationId` are both the guest's id; `notice` is what woke Harper.
   */
  guestTurn?: { key: string; notice?: string };
};
export async function enqueueCareerAgentReply(job: CareerAgentReplyJob, options: { delaySeconds?: number } = {}) {
  job = { ...job, executionEnvironment: job.executionEnvironment ?? careerExecutionEnvironment() };
  const idempotencyKey = `career-reply:${job.replyId}:${job.checkpointKey ?? crypto.randomUUID()}`;
  const delaySeconds = options.delaySeconds && options.delaySeconds > 0 ? Math.ceil(options.delaySeconds) : 0;
  // Admission can wake the same inbox many times; one local consumer owns it
  // until it finishes. Provider publication retains independent retry receipts.
  if (scheduleCareerDevelopmentJob(job.invocationId ? `career-invocation:${job.invocationId}` : idempotencyKey, async () => {
    const { processCareerAgentReply } = await import("./agentReplyWorker");
    return processCareerAgentReply(job);
  }, undefined, delaySeconds * 1000)) return { messageId: null };
  return send(CAREER_AGENT_REPLY_TOPIC, job, {
    idempotencyKey,
    retentionSeconds: 86400,
    ...(delaySeconds ? { delaySeconds } : {}),
  });
}

/** The user message is already saved. A busy conversation defers that same
 * logical reply; queue delivery retries the existing claim instead of dropping it. */
export async function deferBusyCareerAgentReply(
  error: unknown,
  job: CareerAgentReplyJob | undefined,
  publish: (job: CareerAgentReplyJob) => Promise<unknown> = enqueueCareerAgentReply,
) {
  if (!(error instanceof CareerAgentReplyUnavailable) || error.completed || !job)
    return false;
  await publish({ ...job, checkpointKey: job.checkpointKey ?? "initial" });
  return true;
}

