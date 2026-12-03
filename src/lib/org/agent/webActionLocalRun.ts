import "server-only";
import { randomUUID } from "node:crypto";

const MAX_LOCAL_REDELIVERIES = 20;

/**
 * `next dev` has no Vercel Queue credentials, and an unpinned development send
 * would land in the production queue. A job created locally therefore runs in
 * this dev server, with the same consumer and claim as the queue route; the
 * consumer's retry delays are honored here the way the queue would.
 */
export function runCompanyAgentWebActionJobLocally(jobId: string, delivery = 0) {
  const run = async () => {
    const {
      processCompanyAgentWebActionJob,
      WebActionQueuePermanentError,
      WebActionQueueRetryError,
    } = await import("./webActionProcessor.server");
    try {
      await processCompanyAgentWebActionJob(
        { jobId, kind: "web_action_job", version: 1 },
        { messageId: `local-dev:${randomUUID()}` }
      );
    } catch (error) {
      if (error instanceof WebActionQueuePermanentError || delivery >= MAX_LOCAL_REDELIVERIES) {
        console.error("[org-agent/web-action:local]", { jobId, error: error instanceof Error ? error.message : String(error) });
        return;
      }
      const afterSeconds = error instanceof WebActionQueueRetryError
        ? error.retryAfterSeconds
        : Math.min(300, 2 ** (delivery + 1) * 5);
      setTimeout(() => runCompanyAgentWebActionJobLocally(jobId, delivery + 1), afterSeconds * 1_000);
    }
  };
  // Start after the caller records the dispatch, as a queue delivery would.
  setTimeout(() => void run(), 0);
  return { messageId: `local-dev:${jobId}` };
}
