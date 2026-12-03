import "server-only";

import { send } from "@vercel/queue";

export const COMPANY_AGENT_WEB_ACTION_QUEUE_TOPIC =
  "company-agent-web-action-v1";
export const COMPANY_AGENT_WEB_ACTION_QUEUE_RETENTION_SECONDS = 86_400;

export type CompanyAgentWebActionQueueMessage = {
  jobId: string;
  kind: "web_action_job";
  version: 1;
};

function clean(value: unknown) {
  return String(value ?? "").trim();
}

export function parseCompanyAgentWebActionQueueMessage(
  value: unknown
): CompanyAgentWebActionQueueMessage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const message = value as Record<string, unknown>;
  const jobId = clean(message.jobId);
  if (message.version !== 1 || message.kind !== "web_action_job" || !jobId) {
    return null;
  }
  return { jobId, kind: "web_action_job", version: 1 };
}

export async function publishCompanyAgentWebActionJob(jobIdValue: string) {
  const jobId = clean(jobIdValue);
  if (!jobId) throw new Error("Company agent web-action job id is required");
  if (process.env.HARPER_LOCAL_E2E === "1") return { messageId: jobId };
  if (process.env.NODE_ENV === "development") {
    const { runCompanyAgentWebActionJobLocally } = await import("./webActionLocalRun");
    return runCompanyAgentWebActionJobLocally(jobId);
  }
  return send(
    COMPANY_AGENT_WEB_ACTION_QUEUE_TOPIC,
    { jobId, kind: "web_action_job", version: 1 },
    {
      // The durable job ID and claim/lease own execution idempotency. A fresh
      // transport receipt is required to recover a consumed or lost message;
      // reusing the job ID here suppresses that wake-up for up to 24 hours.
      retentionSeconds: COMPANY_AGENT_WEB_ACTION_QUEUE_RETENTION_SECONDS,
    }
  );
}
