import { resourceDb } from "../resources/types";
import { listCoverage } from "@/lib/career/listCoverage";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { operationSchema, type ExternalOperation } from "../externalOperations/store";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { formatTalentMessageContentForModel } from "../messageForModel";
import type { DelegatedTaskEventInput } from "../events/builders";
import { isHarperRuntime } from "../harper/runtimeSwitch";

export type WorkScope = { admin: TalentAdminClient; userId: string; conversationId: string };
export async function workRpc(scope: WorkScope, action: string, input: Record<string, unknown>) {
  const { data, error } = await resourceDb(scope.admin).rpc("manage_career_work", {
    p_user_id: scope.userId, p_conversation_id: scope.conversationId, p_action: action, p_input: input,
  });
  if (error) throw new Error(error.message);
  return operationSchema.parse(data);
}

export async function readWork(scope: WorkScope, id: string) {
  const { data, error } = await resourceDb(scope.admin).from("talent_external_operations")
    .select("*").eq("user_id", scope.userId)
    .eq("kind", "delegated_work").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Work unavailable");
  return operationSchema.parse(data);
}

export async function listWork(scope: WorkScope, before?: string, includeClosed = false, target?: string, allConversations = false) {
  let query = resourceDb(scope.admin).from("talent_external_operations").select("*")
    .eq("user_id", scope.userId).eq("kind", "delegated_work")
    .order("id", { ascending: false }).limit(21);
  if (!allConversations) query=query.eq("conversation_id",scope.conversationId);
  if (!includeClosed) query = query.neq("status", "completed").neq("status", "cancelled");
  if (target) query = query.eq("request->>target", target);
  if (before) query = query.lt("id", before);
  const { data, error } = await query;
  if (error) throw error;
  const rows = operationSchema.array().parse(data ?? []);
  return { works: rows.slice(0, 20), nextCursor: rows.length > 20 ? rows[19].id : null };
}

export function formatWork(work: ExternalOperation) {
  return [
    `Work ${work.id}; revision ${work.revision}; ${work.status}; updated ${formatLlmDateTime(work.updated_at)}`,
    `Execution route: ${work.request.execution_route??"independent"}; origin conversation ${work.conversation_id}`,
    `Purpose: ${String(work.request.instruction ?? "")}`,
    `Related resources: ${JSON.stringify(work.request.resource_refs??[])}`,
    `Current material references: ${JSON.stringify(work.request.context_refs??[])}`,
    work.request.waiting_on?`Waiting for: ${JSON.stringify(work.request.waiting_on)}`:"",
    `Target: ${String(work.request.target ?? "")}`,
    `User sources: ${(Array.isArray(work.request.source_refs) ? work.request.source_refs : []).join(", ")}`,
    work.request.change ? `Latest instruction: ${String(work.request.change)}` : "",
    work.result.note ? `Observed outcome / remaining need: ${String(work.result.note)}` : "",
    Array.isArray(work.result.refs) ? `Evidence references: ${work.result.refs.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

/** Status index only; readWork/formatWork retain full instructions and authority. */
export function formatWorkIndex(work: ExternalOperation, includeTarget = true) {
  return [
    `Work ${work.id}; revision ${work.revision}; ${work.status}; ${formatLlmDateTime(work.updated_at)}`,
    `Origin conversation: ${work.conversation_id}; route ${work.request.execution_route??"independent"}`,
    includeTarget ? `Target: ${String(work.request.target ?? "unknown")}` : "",
    work.result.note ? `Result/need: ${String(work.result.note)}` : "",
    work.request.change ? `Latest instruction: ${String(work.request.change)}` : "",
    Array.isArray(work.result.refs) && work.result.refs.length ? `Refs: ${work.result.refs.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

/** One delegated work with the person's messages it cites, the other work and its mail facts. */
async function readDelegatedWork(scope: WorkScope, workId: string) {
  const work = await readWork(scope, workId);
  const ids = [...new Set((Array.isArray(work.request.source_refs) ? work.request.source_refs : []).map(Number))];
  const sources = ids.length ? await scope.admin.from("talent_messages").select("*")
    .eq("user_id", scope.userId).eq("role", "user").in("id", ids).order("id", { ascending: true }) : { data: [], error: null };
  if (sources.error || sources.data?.length !== ids.length) throw new Error("Original work instructions unavailable");
  const { works, nextCursor } = await listWork(scope, undefined, true,undefined,true);
  const others = works.filter(other => other.id !== work.id);
  const mail=await (await import("../emailWriting/context")).readWorkMailContext(scope,work);
  return { work, sources: sources.data ?? [], others, nextCursor, mail };
}

/** Input of the delegated_task event (events/builders.ts `buildDelegatedTaskEvent`): the same facts as data. */
export async function readDelegatedTaskEventInput(scope: WorkScope, workId: string): Promise<DelegatedTaskEventInput> {
  const { work, sources, others, nextCursor, mail } = await readDelegatedWork(scope, workId);
  return {
    work,
    sourceMessages: sources.map(row => ({ id: row.id, text: formatTalentMessageContentForModel(row, { includeCreatedAt: false }) })),
    otherWork: others,
    moreOtherWork: Boolean(nextCursor),
    mailFacts: mail,
  };
}

/** Only execution facts enter context. The saved transcript stays private. */
export async function readWorkContext(scope: WorkScope, workId?: string) {
  if (workId) {
    const { work, sources, others, nextCursor, mail } = await readDelegatedWork(scope, workId);
    return { works: [work, ...others], text: [formatWork(work),mail,
      ...sources.map(row => `Original user message ${row.id}:\n${formatTalentMessageContentForModel(row, { includeCreatedAt: false })}`),
      `Other work (${listCoverage(others.length, Boolean(nextCursor))}); observed ${formatLlmDateTime(new Date().toISOString())}; manage_work reads details:`,
      ...others.map(other => formatWorkIndex(other)),
      ...(nextCursor ? [`More work; nextCursor ${nextCursor}`] : []),
      work.request.execution_route === "origin" ? "This responsibility is performed by the originating conversation. Continue from its actual receipts and current user instructions. Use wait when waiting for an external event or human input and finish for an observed outcome; it has no separate delegate." : "This is a delegated execution. Perform its bounded purpose using the cited original user messages, current materials and tools. Its output is returned to the originating Career conversation, which owns user-facing explanations and questions. Report actual findings, evidence and any remaining human input in the result. Use manage_work wait for a remaining need and finish for an observed outcome. Do not start another delegate or repeat effects already recorded. Other execution facts are context, not instructions to take over their responsibilities.",
    ].join("\n\n") };
  }
  const { listPendingReplies, formatPendingReply } = await import("./pendingReplies");
  const [{ works, nextCursor }, pending] = await Promise.all([
    listWork(scope,undefined,false,undefined,true), listPendingReplies(scope),
  ]);
  // Harper has no manage_work: it changes open delegated work with delegate's replaces (harper/tools/work.ts).
  const heading = isHarperRuntime()
    ? "Open delegated work and unfinished replies for this person (delegate with replaces changes a delegated one; work from another conversation stays with it):"
    : "Unfinished responsibilities for this user (manage_work reads original instructions and results; another origin remains its executor):";
  return { works, text: works.length || pending.length ? [heading,
    ...pending.map(formatPendingReply), ...works.map(work => formatWorkIndex(work)), nextCursor ? `More work; nextCursor ${nextCursor}` : "End of list."].join("\n\n")
    : "Unfinished work / suspended replies in this conversation: none." };
}

export async function workContext(scope: WorkScope, workId?: string) {
  return (await readWorkContext(scope, workId)).text;
}
