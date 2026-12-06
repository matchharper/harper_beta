import type { ExternalOperation, ExternalToolContext } from "../externalOperations/store";
import { CAREER_BROWSER_KEEP_ALIVE_SECONDS } from "./lifetime";

/** The browser agent's own receipt answer, kept as given and read case-insensitively. */
export function browserRunSubmission(result: Record<string, unknown>): "yes" | "no" | "unclear" | null {
  const value = typeof result.submitted === "string" ? result.submitted.trim().toLowerCase() : "";
  return value === "yes" || value === "no" || value === "unclear" ? value : null;
}

const verificationOf = (result: Record<string, unknown>) =>
  typeof result.verificationCode === "string" ? result.verificationCode.trim().toLowerCase() : "";

/** Whether the run stopped at a screen waiting for a code the site emailed, without submitting. */
export function browserRunAwaitsEmailCode(result: Record<string, unknown>) {
  return verificationOf(result) === "email" && browserRunSubmission(result) !== "yes";
}

/** Whether the run stopped at a screen waiting for the applicant to open a link the site emailed, without submitting. */
export function browserRunAwaitsEmailLink(result: Record<string, unknown>) {
  return verificationOf(result) === "email_link" && browserRunSubmission(result) !== "yes";
}

/**
 * How the verification screen a run left open reaches the applicant (a code by email or phone, a link by email), or
 * null when it left none or the site received the application. Every run reports verificationCode, "none" when no
 * screen waits.
 */
export function browserRunAwaitsVerification(result: Record<string, unknown>): "email" | "email_link" | "phone" | null {
  const channel = verificationOf(result);
  return (channel === "email" || channel === "email_link" || channel === "phone") && browserRunSubmission(result) !== "yes"
    ? channel : null;
}

/** A verification screen stays open only while its browser does, which closes CAREER_BROWSER_KEEP_ALIVE_SECONDS after its last run. */
const VERIFICATION_SCREEN_MS = (CAREER_BROWSER_KEEP_ALIVE_SECONDS + 5 * 60) * 1000;

/**
 * Whether an application in this conversation waits at a site's verification screen: the newest run of its browser
 * left one open while that browser may still be up. The person's next message (the code, a question about it) is then
 * application work, though nothing in it says so.
 */
export async function conversationAwaitsVerification(
  context: Pick<ExternalToolContext, "admin" | "userId">,
  conversationId: string,
  now = Date.now()
) {
  const { data, error } = await (context.admin.from as any)("talent_external_operations")
    .select("parent_id,status,result").eq("user_id", context.userId).eq("conversation_id", conversationId)
    .eq("kind", "browser_run").gte("updated_at", new Date(now - VERIFICATION_SCREEN_MS).toISOString())
    .order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  const newest = new Map<string, { status?: string; result?: Record<string, unknown> | null }>();
  for (const run of (data ?? []) as { parent_id?: string | null; status?: string; result?: Record<string, unknown> | null }[])
    if (run.parent_id && !newest.has(run.parent_id)) newest.set(run.parent_id, run);
  return [...newest.values()].some((run) => run.status === "completed" && browserRunAwaitsVerification(run.result ?? {}) !== null);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A run whose receipt says the site received the application moves the linked opportunity to 지원함 (applied),
 * as the candidate would with the stage button. Only a saved or unstaged opportunity moves: a later stage the
 * candidate or company already set (connected, offer, closed, hidden) is never moved back.
 */
export async function markSubmittedApplications(
  context: Pick<ExternalToolContext, "admin" | "userId">,
  execution: ExternalOperation
) {
  if (execution.kind !== "browser_run" || browserRunSubmission(execution.result) !== "yes") return [];
  const roleIds = [...new Set((Array.isArray(execution.request.role_refs) ? execution.request.role_refs : [])
    .filter((id): id is string => typeof id === "string" && UUID.test(id)))];
  if (!roleIds.length) return [];
  const { data, error } = await (context.admin.from("talent_opportunity_recommendation") as any)
    .select("id,saved_stage").eq("talent_id", context.userId).in("role_id", roleIds);
  if (error) throw new Error(error.message);
  const items = ((data ?? []) as { id: string; saved_stage: string | null }[])
    .filter((row) => !row.saved_stage || row.saved_stage === "saved")
    .map((row) => ({ recommendationId: row.id, savedStage: "applied" }));
  if (!items.length) return [];
  const { setOpportunityStages } = await import("../matching/opportunityStages");
  return (await setOpportunityStages({ admin: context.admin as any, userId: context.userId, items, actor: "harper_submission" })).stageUpdates;
}
