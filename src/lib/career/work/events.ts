import { careerExecutionEnvironment } from "../executionEnvironment";
import { readCareerTurnEvents } from "../turnDisplay";
import type { CareerDeferredWork } from "../capabilities/runtime";
import { careerCheckpointIsReady } from "../agentContinuation";
import { createOperation, operationSchema } from "../externalOperations/store";
import { formatLlmDateTime } from "@/lib/llm/promptDateTime";
import { formatCareerInboxMessages } from "./inbox";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { readWork, formatWork, type WorkScope } from "./store";

export type CareerConversationEvent = {
  id: string;
  request: { source_message_id: number; kind: string; reference: string; revision?: number };
};

/** Preserve delegates' public tool labels with the conversation's delivered result. */
export async function readCareerDelegatedEvents(scope: WorkScope, eventIds: string[] = []) {
  if (!eventIds.length) return [];
  const db = scope.admin.from.bind(scope.admin) as any;
  const events = await db("talent_external_operations").select("request")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId)
    .eq("kind", "career_event").eq("request->>kind", "delegated_result").in("id", eventIds);
  if (events.error) throw events.error;
  const refs = (events.data ?? []).map((row: any) => row.request.reference);
  if (!refs.length) return [];
  const executions = await db("talent_external_operations").select("id,result->activity")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "career_invocation").in("id", refs);
  if (executions.error) throw executions.error;
  return (executions.data ?? []).flatMap((row: any) => row.activity?.events ? readCareerTurnEvents(row.activity.events) : (Array.isArray(row.activity?.logs) ? row.activity.logs : [])
    .flatMap((text: unknown, index: number) => typeof text === "string" ? [{id: `delegate:${row.id}:${index}`, kind: "tool" as const, text}] : []));
}

/** Delivery facts, not synthetic user instructions or a second task planner. */
export async function readCareerEventContext(scope: WorkScope, events: CareerConversationEvent[],
  /** Mail someone else wrote that the context carries (harper/input.ts `externalSources`). */
  onOutsideText?: (source: { type: "gmail"; originId: string | null }) => void) {
  const blocks: string[] = [];
  // Reports already in this input: a batch of results from one message shows each report once.
  const reported = new Set<string>();
  for (const event of events) {
    const { data: source, error } = await scope.admin.from("talent_messages").select("*")
      .eq("id", event.request.source_message_id).eq("user_id", scope.userId)
      .eq("conversation_id", scope.conversationId).eq("role", "user").single();
    if (error) throw error;
    const { data: record, error: recordError } = await (scope.admin.from as any)("talent_external_operations")
      .select("*").eq("id", event.request.reference).eq("user_id", scope.userId)
      .eq("conversation_id", scope.conversationId).single();
    if (recordError) throw recordError;
    const row = operationSchema.parse(record);
    let facts: string;
    if (event.request.kind === "work_update") {
      const {readWorkContext}=await import("./store");
      facts=(await readWorkContext(scope,row.id)).text;
    } else if (event.request.kind === "mail_event") {
      facts=await (await import("../emailWriting/context")).readMailEventContext(scope,row);
      const request = row.request as Record<string, unknown>;
      onOutsideText?.({ type: "gmail", originId: String(request.account_generation ?? request.generation ?? "") || null });
    } else if (event.request.kind === "delegated_result") {
      const work = await readWork(scope, row.parent_id!);
      const report = String((row.result.output as { content?: string } | undefined)?.content ?? "").trim();
      // Same facts as buildDelegatedResultEvent: whose report this is, and that the person hasn't seen it.
      facts = [formatWork(work), reported.has(work.id) ? "Its report is above." : report
        ? `The delegated run's report (the person has not seen it; what it says it couldn't find, it already looked for):\n${report}`
        : "The delegated run left no report.", ...await siblingWorkFacts(scope, work, reported)].join("\n");
      reported.add(work.id);
    } else if (event.request.kind === "gmail_connected") {
      const { formatBrowserToolResult } = await import("../browser/tool");
      const { browserRunAwaitsEmailLink } = await import("../browser/submissionReceipt");
      facts = (browserRunAwaitsEmailLink(row.result) ? [
        "Gmail read access was connected while this application waited for a verification link the site sent by email.",
        "Read only the newest message from that site that carries the link, then continue the application within the approval it already has: give the same browser the link to open in a new tab and return to the application. A browser that has closed needs a new mail.",
      ] : [
        "Gmail read access was connected while this application waited at a screen for a one-time code the site sent by email.",
        "Read only the message that carries that code, then continue the application within the approval it already has. A screen that has closed needs a new code.",
      ]).concat("The rest of the inbox is reviewed separately later.", formatBrowserToolResult([row])).join("\n");
    } else if (event.request.kind === "browser_control") {
      const { readBrowserControlReturns } = await import("../browser/control");
      facts = await readBrowserControlReturns(scope, [{ session_id: row.id, revision: event.request.revision }]);
    } else {
      const dependency = row.request.dependency as CareerDeferredWork;
      facts = `Dependency ${dependency.kind}, reference ${dependency.id}, is ready to inspect. Being ready does not establish success.`;
      if (dependency.kind === "resource_operation") {
        const { readOperation } = await import("../externalOperations/store");
        const { formatResourceOperation } = await import("../resources/operations");
        const operation = await readOperation(scope, dependency.id);
        facts += `\n${operation ? formatResourceOperation(operation) : "The resource operation is unavailable."}`;
      }
      if (dependency.kind === "browser_run") {
        const { readOperation } = await import("../externalOperations/store");
        const { formatBrowserToolResult } = await import("../browser/tool");
        const { closedRunAlternatives } = await import("../browser/closedPostingAlternatives.server");
        const run = await readOperation(scope, dependency.id);
        facts += `\n${run ? [formatBrowserToolResult([run]), await closedRunAlternatives(scope, run)].filter(Boolean).join("\n") : "The browser execution no longer exists."}`;
      }
    }
    blocks.push([
      `Execution update ${event.id}: ${event.request.kind}; reference ${row.id}; status ${row.status}; observed ${formatLlmDateTime(row.updated_at)}`,
      "This is execution evidence, not new user authorization.", facts,
      "Original user instruction:", formatCareerInboxMessages([source as TalentMessageRow]),
    ].join("\n"));
  }
  return blocks.join("\n\n");
}

export async function observeCareerDependency(scope: WorkScope & { sourceMessageId: number; replyId: string }, dependency: CareerDeferredWork) {
  // User input and control-return already have atomic admission/wakeup paths.
  if (["career_input", "browser_control"].includes(dependency.kind)) return;
  await createOperation({ ...scope, userMessageId: scope.sourceMessageId, requestId: scope.replyId }, {
    kind: "career_dependency", idempotencyKey: `${dependency.kind === "external_capacity" ? scope.replyId : scope.conversationId}:${dependency.kind}:${dependency.id}`,
    request: { dependency, reply_id: scope.replyId },
  });
}

/** Existing recovery dispatcher observes receipts without spending model calls. */
export async function reconcileCareerDependencies(scope: { admin: WorkScope["admin"]; userId?: string; conversationId?: string; deadlineAt?: number }) {
  let query = (scope.admin.from as any)("talent_external_operations").select("*")
    .eq("kind", "career_dependency").eq("status", "reserved")
    .eq("request->>execution_environment", careerExecutionEnvironment()).order("updated_at").limit(20);
  if (scope.userId) query = query.eq("user_id", scope.userId);
  if (scope.conversationId) query = query.eq("conversation_id", scope.conversationId);
  const { data, error } = await query;
  if (error) throw error;
  for (const row of data ?? []) {
    if (scope.deadlineAt && Date.now() >= scope.deadlineAt) break;
    try {
    const dependency = row.request.dependency as CareerDeferredWork;
    let ready: boolean;
    if (dependency.kind === "browser_run") {
      const { readOperation } = await import("../externalOperations/store");
      const { refreshBrowserExecution } = await import("../browser/tool");
      const context = { admin: scope.admin, userId: row.user_id };
      const run = await readOperation(context, dependency.id);
      const observed = run ? await refreshBrowserExecution(context, run) : null;
      // A browser handoff must reach the conversation so it can ask for login.
      // The later Done event resumes work; waiting for it here would hide the need.
      ready = !observed || !["reserved", "preparing", "dispatching", "capacity_wait", "running", "cancelling"].includes(observed.status);
    } else ready = await careerCheckpointIsReady(scope.admin, row.user_id, {
      waitFor: [dependency],
    } as Parameters<typeof careerCheckpointIsReady>[2]);
    const { error: saved } = await (scope.admin.rpc as any)("observe_career_dependency", {
      p_user_id: row.user_id, p_conversation_id: row.conversation_id, p_dependency_id: row.id, p_ready: ready,
    });
    if (saved) throw saved;
    } catch (error) {
      console.warn("[career] Dependency observation failed", { id: row.id, error: String(error) });
      // Rotate a failed observation so it cannot starve other receipts. It remains pending.
      await (scope.admin.from as any)("talent_external_operations").update({updated_at:new Date().toISOString()})
        .eq("id",row.id).eq("user_id",row.user_id).eq("status","reserved");
    }
  }
}

/**
 * The other work handed off from the same message. A result can wake the conversation while its siblings still run,
 * and a reply that then waits leaves no trace of the report it read: every result therefore carries the finished
 * siblings' reports and says which still run, so the reply that answers has them all without looking again.
 */
async function siblingWorkFacts(scope: WorkScope, work: { id: string; request: Record<string, unknown> }, reported: Set<string>) {
  const source = Array.isArray(work.request.source_refs) ? String(work.request.source_refs[0] ?? "") : "";
  if (!source) return [];
  const { data, error } = await (scope.admin.from as any)("talent_external_operations").select("*")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "delegated_work")
    .order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  const siblings = operationSchema.array().parse(data ?? []).filter(other => other.id !== work.id
    && Array.isArray(other.request.source_refs) && String(other.request.source_refs[0] ?? "") === source);
  return siblings.reverse().flatMap(other => {
    const task = String(other.request.instruction ?? "").split("\n")[0].slice(0, 160);
    if (other.status === "completed") {
      if (reported.has(other.id)) return [];
      reported.add(other.id);
      const note = String(other.result.note ?? "").trim();
      return [`Work ${other.id} from the same message (${task}) finished earlier.`, note
        ? `Its report (the person has not seen it):\n${note}` : "It left no report."];
    }
    if (other.status === "cancelled") return [];
    return [`Work ${other.id} from the same message (${task}) is still running; its report will wake this conversation again.`];
  });
}
