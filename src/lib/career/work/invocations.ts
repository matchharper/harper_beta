import { CLAUDE_HAIKU_MODEL } from "@/lib/llm/modelConfig";
import { CAREER_DELEGATED_TEXT_CHAT_MODEL, resolveCareerTextChatModel } from "../textChatModelConfig";
import { isHarperRuntime } from "../harper/runtimeSwitch";
import { claimCareerChatInputs, readCareerInboxContext } from "../chatInputCache.server";
import type { RunCareerChatTurnArgs } from "../chatTurn";
import { ownsCareerExecution } from "../executionEnvironment";
import { createDelegatedTurnAdapter } from "./output";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { enqueueCareerAgentReply, type CareerAgentReplyJob } from "../agentReplyQueue";
import { CareerAgentReplyUnavailable, CareerInvocationRetryLater } from "../agentReplyError";
import { CareerReplyContinuation, type CareerReplyCheckpoint } from "../capabilities/runtime";
import { careerCheckpointIsReady } from "../agentContinuation";
import { cancelCareerTurnWork, CareerTurnCancelled } from "../turnCancellation.server";
import { readWork, type WorkScope } from "./store";
import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { createCareerInvocationActivity } from "./activity";
import { readCareerInbox } from "./inbox";
import type { ExternalOperation } from "../externalOperations/store";

export async function publishCareerInvocations(args: { admin: TalentAdminClient; userId?: string; conversationId?: string }, publish: (job:CareerAgentReplyJob)=>Promise<unknown> = enqueueCareerAgentReply) {
  const { data, error } = await (args.admin.rpc as any)("claim_career_invocations", {
    p_limit: 20, p_user: args.userId ?? null, p_conversation: args.conversationId ?? null,
  });
  if (error) throw error;
  const results = await Promise.allSettled((data ?? []).map((row: any) => publish({
    userId: row.user_id, conversationId: row.conversation_id, replyId: `invocation:${row.id}`, invocationId: row.id,
  })));
  return { dispatched: results.filter(r => r.status === "fulfilled").length, deferred: results.filter(r => r.status === "rejected").length };
}

export type CareerInvocationDelivery = Pick<RunCareerChatTurnArgs, "onLiveMessage" | "onArtifactMessage" | "initialSetting" | "initialConversation" | "scheduleAfter" | "deadlineAt"> & {
  initialSourceMessage?: TalentMessageRow;
  /** An owner-scoped server read, never supplied by the browser. */
  initialInvocation?: ExternalOperation | null;
};

export async function processCareerInvocation(scope: WorkScope, invocationId: string, delivery: CareerInvocationDelivery = {}) {
  const deadlineAt = Math.min(delivery.deadlineAt ?? Infinity, Date.now() + 1_150_000);
  let currentId: string | false | void = invocationId;
  do {
    const attemptedId: string = currentId;
    const attemptStartedAt = new Date().toISOString();
    try {
      currentId = await processInvocation(scope, attemptedId, deadlineAt, delivery);
    } catch (error) {
      if (error instanceof CareerInvocationRetryLater) throw error;
      const outcome = await recordCareerInvocationFailure(scope, attemptedId, attemptStartedAt, error);
      if (outcome.state === "retry" || outcome.state === "deferred") {
        throw new CareerInvocationRetryLater(outcome.retryAfterSeconds, error);
      }
      if (outcome.state !== "recovered") return;
      currentId = outcome.nextInvocationId ?? undefined;
    }
    delivery = { ...delivery, initialSetting: undefined, initialConversation: undefined, initialSourceMessage: undefined, initialInvocation: undefined };
  } while (typeof currentId === "string" && Date.now() < deadlineAt);
  if (typeof currentId === "string") {
    // The next inbox already exists durably, including the completion/admission race.
    await publishCareerInvocations(scope);
    return false;
  }
  return currentId;
}

type InvocationFailureOutcome =
  | { state: "retry"; count: number; retryAfterSeconds: number }
  | { state: "deferred"; retryAfterSeconds: number }
  | { state: "recovered"; nextInvocationId: string | null }
  | { state: "failed"; count: number }
  | { state: "gone" };

async function recordCareerInvocationFailure(scope: WorkScope, invocationId: string, attemptStartedAt: string, error: unknown): Promise<InvocationFailureOutcome> {
  const message = typeof (error as { message?: unknown } | null)?.message === "string"
    ? (error as { message: string }).message : String(error);
  const rpc = scope.admin.rpc.bind(scope.admin) as any;
  const input = {
    p_user_id: scope.userId, p_conversation_id: scope.conversationId, p_invocation_id: invocationId, p_error: message,
  };
  let { data, error: rpcError } = await rpc("record_career_invocation_failure", {
    ...input, p_attempt_started_at: attemptStartedAt,
  });
  // An older database can record the error with the original signature.
  if (rpcError?.code === "PGRST202") {
    ({ data, error: rpcError } = await rpc("record_career_invocation_failure", input));
  }
  // Without the record the old behaviour stays: the queue redelivers.
  if (rpcError) {
    console.error("[career-invocation] failure not recorded", { invocationId, error: rpcError.message });
    throw error;
  }
  const outcome = data as InvocationFailureOutcome;
  if (outcome.state === "deferred" || outcome.state === "recovered") return outcome;
  const log = { userId: scope.userId, conversationId: scope.conversationId, invocationId, outcome: outcome.state,
    attempts: "count" in outcome ? outcome.count : null, error: message.slice(0, 2000) };
  console.warn("[career-invocation] attempt failed", log);
  if (outcome.state === "failed") {
    const { recordCareerTurnFailure } = await import("./failureNotice.server");
    await recordCareerTurnFailure(scope, log).catch(cause =>
      console.error("[career-invocation] failure notice not saved", { invocationId, cause: String(cause) }));
  }
  return outcome;
}

async function processInvocation(scope: WorkScope, invocationId: string, deadlineAt: number, delivery: CareerInvocationDelivery): Promise<string | false | void> {
  const db = scope.admin.from.bind(scope.admin) as any;
  const initial = delivery.initialInvocation;
  const found = initial?.id === invocationId && initial.user_id === scope.userId && initial.conversation_id === scope.conversationId && initial.kind === "career_invocation"
    ? { data: initial, error: null }
    : await db("talent_external_operations").select("*").eq("id", invocationId)
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "career_invocation").maybeSingle();
  if (found.error) throw found.error;
  const invocation = found.data;
  if (!invocation || invocation.status === "completed" || !ownsCareerExecution(invocation.request.execution_environment)) return;
  // After a failure the next attempt waits; an earlier delivery (another queue
  // message, a resend) leaves it for then without counting as a failure.
  const nextAttemptAt = Date.parse(invocation.provider_refs?.failures?.nextAttemptAt ?? "");
  if (nextAttemptAt > Date.now()) throw new CareerInvocationRetryLater(Math.ceil((nextAttemptAt - Date.now()) / 1000));
  const workId = invocation.parent_id as string | undefined;
  const inboxId = !workId && Array.isArray(invocation.request.input_message_ids) ? invocationId : undefined;
  const replyId = `invocation:${invocation.id}`;
  const browserReturns = invocation.request.browser_control_returns ?? [];
  const complete = async (cancelled = false, observed = browserReturns) => {
    const { data, error } = await (scope.admin.rpc as any)("finish_career_invocation", {
      p_user_id: scope.userId, p_conversation_id: scope.conversationId, p_invocation_id: invocationId,
      p_cancelled: cancelled, p_observed_browser_returns: observed,
    });
    if (error) throw error;
    // The loop starts a successor immediately. Publishing it here would race
    // that executor and could unnecessarily move its output off the live stream.
    return (data ?? undefined) as string | undefined;
  };
  if (Array.isArray(invocation.request.cancel_reply_ids)) {
    for (const id of invocation.request.cancel_reply_ids) {
      await cancelCareerTurnWork({ ...scope, replyId: id });
    }
    return await complete();
  }
  if (typeof invocation.request.cleanup_browser_session === "string") {
    const { executeUseBrowser } = await import("../browser/tool");
    const result = await executeUseBrowser({ action: "close", session_id: invocation.request.cleanup_browser_session },
      { ...scope, requestId: `cleanup:${invocationId}`, deadlineAt: Date.now() });
    if (result.session?.status !== "closed") throw new Error("Browser cleanup is not yet confirmed");
    return await complete();
  }
  const work = workId ? await readWork(scope, workId) : undefined;
  if (work && ["completed", "cancelled"].includes(work.status)) {
    const { releaseWorkBrowsers } = await import("./resources");
    await releaseWorkBrowsers(scope, work.id, work.status === "cancelled");
    // A run left over for work that is already closed (its change reached the run that finished it) has no result of
    // its own: completing it as cancelled queues no empty report for the conversation. A run that saved its report and
    // closed the work before failing still delivers that report.
    return await complete(!invocation.result?.output);
  }
  if (work && invocation.request.cleanup === true) {
    const { releaseWorkBrowsers } = await import("./resources");
    await releaseWorkBrowsers(scope, work.id);
    return await complete();
  }
  const sourceId = Number(invocation.request.source_message_id);
  const initialSource = delivery.initialSourceMessage;
  const sourceResult = initialSource?.id === sourceId && initialSource.user_id === scope.userId && initialSource.conversation_id === scope.conversationId && initialSource.role === "user"
    ? { data: initialSource, error: null }
    : await scope.admin.from("talent_messages").select("*").eq("id", sourceId)
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("role", "user").maybeSingle();
  if (sourceResult.error) throw sourceResult.error;
  if (!sourceResult.data) {
    if (inboxId) throw new Error("Conversation input source unavailable");
    return await complete();
  }
  const source = sourceResult.data as TalentMessageRow;
  let claimedInbox: RunCareerChatTurnArgs["claimedInbox"];
  let preparedInputs: Awaited<ReturnType<typeof readCareerInboxContext>> | undefined;
  let completionCommitted = false;
  let nextInvocationId: string | undefined;
  let needsCompletionEmail: boolean | undefined;
  if (inboxId) {
    const claimId = crypto.randomUUID();
    const bundled = await claimCareerChatInputs(scope, inboxId, claimId);
    preparedInputs = bundled?.prepared;
    const { data, error } = bundled ? { data: bundled.claim, error: null } : await (scope.admin.rpc as any)("claim_career_inbox", {
      p_user_id: scope.userId, p_conversation_id: scope.conversationId,
      p_invocation_id: inboxId, p_claim_id: claimId,
    });
    if (error) throw error;
    if (!data?.accepted) return data?.completed ? await complete(false, null) : false;
    claimedInbox = { claimId, state: data.state };
  }
  try {
    const saved = claimedInbox ? { data: { state: claimedInbox.state }, error: null } : await db(workId ? "talent_agent_work_runtime" : "talent_agent_runtime").select("state")
      .eq(workId ? "work_id" : "conversation_id", workId ?? scope.conversationId).eq("user_id", scope.userId).maybeSingle();
    if (saved.error) throw saved.error;
    if (saved.data?.state?.completedReplyIds?.[replyId] !== undefined) return await complete(false, null);
    const checkpoint = (claimedInbox?.state.checkpoint ?? saved.data?.state?.checkpoints?.[replyId]) as CareerReplyCheckpoint | undefined;
    // A change to delegated work queues a run of its own, but a run of the same work that is still going reads the change
    // at its next step (agentTurnRuntime work inbox) and carries it on with what it has done. This one waits meanwhile
    // and closes once that run has finished the work.
    if (work && !checkpoint && await otherRunCarriesWork(scope, saved.data?.state, replyId)) return false;
    const resumeDependenciesPending = Boolean(checkpoint && !await careerCheckpointIsReady(scope.admin, scope.userId, checkpoint));
    if (resumeDependenciesPending) {
      if (checkpoint?.waitFor?.some(work => ["browser_run", "browser_control", "external_capacity"].includes(work.kind))) return false;
      const input = inboxId ? await readCareerInbox(scope, inboxId) : undefined;
      if (!input || (!input.messages.length && !input.events?.length)) return false;
    }
    const [browserReturnContext, { executeCareerChatTurn }, prepared] = await Promise.all([
      browserReturns.length ? import("../browser/control").then(module => module.readBrowserControlReturns(scope, browserReturns)) : undefined,
      import("../chatTurn"),
      preparedInputs ?? (inboxId ? readCareerInboxContext(scope, inboxId) : undefined),
    ]);
    const inputSnapshot = prepared?.inbox;
    // A turn started only by a member's mail to Ashley acts toward no one; the person starts those steps in Harper.
    const mailStarted = workId ? null : await mailStartedAllowedTools(inputSnapshot?.messages?.length ? inputSnapshot.messages : [source]);
    // A turn started only by recommendation buttons answers the reactions; a chat input makes it an ordinary turn.
    const feedbackStarted = workId ? null : await (await import("../opportunityFeedbackTurn")).opportunityFeedbackTurnOptions({
      ...scope, inputs: inputSnapshot?.messages?.length ? inputSnapshot.messages : [source],
    });
    const activity = createCareerInvocationActivity(scope, invocationId, browserReturns);
    let executionClaim = claimedInbox?.claimId;
    if (executionClaim) void activity.start(executionClaim);
    // The revision this run has read. A change made while it runs reaches it at its next step and moves this forward, so
    // its external actions and its report are checked against the work as it now reads it.
    // The previous runtime's delegated run moves its own revision (manage_work wait), so only a Harper run reads changes.
    const liveWork = work && isHarperRuntime() ? { id: work.id, revision: work.revision } : undefined;
    try {
      await executeCareerChatTurn({ ...scope, ...delivery, existingSourceMessage: source, userMessage: null, agentReplyId: replyId,
        workId, workRevision: work?.revision, liveWork,
        // A run Harper marked quick (delegate quick) reads and reports on the cheaper model; other delegated work runs in
        // the background with nobody waiting on its steps.
        ...(work?.request?.pace === "quick" ? { workQuick: true, assistantModel: CLAUDE_HAIKU_MODEL, assistantAnthropicEffort: "medium" as const }
          : work ? delegatedModel() : {}),
        ...(workId ? { adapter: createDelegatedTurnAdapter(scope, invocationId, source, () => activity.flush(), () => executionClaim,
          liveWork ?? (work ? { id: work.id, revision: work.revision } : undefined)) } : {}),
        inboxId, claimedInbox, resumeDependenciesPending, initialInboxSnapshot: inputSnapshot, hasCheckpoint: Boolean(checkpoint),
        ...(prepared ? { initialChatInputs: prepared.context, initialSetting: prepared.context.setting,
          initialConversation: prepared.context.conversation } : {}),
        invocationBrowserReturns: browserReturns,
        ...(mailStarted ? { allowedToolNames: mailStarted } : {}),
        ...(feedbackStarted ?? {}),
        onInvocationCompleted: (next, completionEmail) => {
          completionCommitted = true;
          nextInvocationId = next ?? undefined;
          needsCompletionEmail = completionEmail;
        },
        previousTurn: saved.data?.state?.previous ? { offeredCapabilities: saved.data.state.previous.offered, toolResults: saved.data.state.previous.toolResults, handbooks: saved.data.state.previous.handbooks } : undefined,
        previousHandbooks: saved.data?.state?.handbooks,
        pendingInputMessageId: inputSnapshot?.historyBeforeMessageId,
        applicationEvent: browserReturnContext || undefined,
        ...(workId ? { assistantMessagePayload: { careerWorkId: workId } } : {}),
        deadlineAt,
        // The invocation itself is the outbox; checkpoint-first crash is recoverable.
        onAgentCheckpoint: checkpoint => activity.checkpoint(checkpoint),
        onAgentTurnStarted: async claimId => {
          if (executionClaim === claimId) return;
          executionClaim = claimId;
          return activity.start(claimId);
        },
        onThinkingLog: (_status, logs) => activity.record(logs),
        ...(workId ? { onToolActivity: (name: string | null) => activity.tool(name) } : {}),
        onTurnPlan: items => activity.plan(items),
        onApplicationCheck: () => activity.applicationCheck(),
      });
      await activity.flush();
      const next = completionCommitted ? nextInvocationId : await complete();
      // A reply that brought the result of background work they asked to be emailed about sends that email, though
      // nobody turned the switch on for this reply itself.
      let inherited = false;
      if (inboxId) {
        try {
          const { inheritWorkCompletionEmail } = await import("../backgroundWork/server");
          inherited = await inheritWorkCompletionEmail(scope, invocationId);
        } catch (error) {
          console.warn("[career-work] Work completion email not carried", { invocationId, error: String(error) });
        }
      }
      if (needsCompletionEmail !== false || inherited) {
        const scheduleEmail = async () => {
          await (await import("../background/replyCompletionEmail")).scheduleCareerCompletionEmail(scope, invocationId, "completed");
        };
        if (delivery.scheduleAfter) delivery.scheduleAfter(scheduleEmail);
        else await scheduleEmail();
      }
      return next;
    } catch (error) {
      await activity.flush();
      if (error instanceof CareerReplyContinuation) {
        if (!inboxId) return false;
        if (error.checkpoint.waitFor?.length) return false;
        const input = await readCareerInbox(scope, inboxId);
        return input.messages.length || input.events?.length ? inboxId : false;
      }
      if (error instanceof CareerTurnCancelled) return await complete(true);
      if (error instanceof CareerAgentReplyUnavailable) return error.completed ? await complete(false, null) : false;
      if (!(error instanceof CareerAgentReplyUnavailable)) {
        await (scope.admin.rpc as any)("record_career_invocation_progress", {
          p_user_id: scope.userId, p_conversation_id: scope.conversationId, p_invocation_id: invocationId,
          p_claim_id: executionClaim, p_patch: { last_error: error instanceof Error ? error.message : "Execution interrupted", failed_at: new Date().toISOString() },
        });
      }
      throw error;
    }
  } finally {
    if (claimedInbox && !completionCommitted) {
      await (scope.admin.rpc as any)("release_career_agent_turn", {
        p_user_id: scope.userId, p_conversation_id: scope.conversationId,
        p_reply_id: replyId, p_claim_id: claimedInbox.claimId,
      });
    }
  }

}

function delegatedModel() {
  const { model, openAIResponsesReasoningEffort } = resolveCareerTextChatModel(CAREER_DELEGATED_TEXT_CHAT_MODEL);
  return { assistantModel: model, assistantOpenAIResponsesReasoningEffort: openAIResponsesReasoningEffort };
}

/** Whether another, unfinished run of this delegated work holds it now or has stopped partway (its checkpoint). */
async function otherRunCarriesWork(scope: WorkScope, state: Record<string, any> | null | undefined, replyId: string) {
  const active = state?.activeReply && Date.parse(String(state.activeReply.expiresAt ?? "")) > Date.now() ? [String(state.activeReply.replyId ?? "")] : [];
  const replies = [...new Set([...active, ...Object.keys(state?.checkpoints ?? {})])].filter(id => id && id !== replyId);
  const ids = replies.flatMap(id => id.startsWith("invocation:") ? [id.slice("invocation:".length)] : []);
  if (!ids.length) return false;
  const { data, error } = await (scope.admin.from as any)("talent_external_operations").select("id")
    .eq("user_id", scope.userId).eq("conversation_id", scope.conversationId).eq("kind", "career_invocation")
    .neq("status", "completed").in("id", ids).limit(1);
  if (error) throw error;
  return Boolean(data?.length);
}

/** The allow list of a turn whose every input is a member's mail to Ashley (career/mailStartedTurn.ts); null otherwise. */
async function mailStartedAllowedTools(inputs: readonly TalentMessageRow[]): Promise<string[] | null> {
  const { isAshleyInboxMail, mailStartedToolNames, mailStartedHarperToolNames } = await import("../mailStartedTurn");
  if (!inputs.length || !inputs.every(isAshleyInboxMail)) return null;
  const { isHarperRuntime } = await import("../harper/runtime");
  if (isHarperRuntime()) {
    // The Harper list names its own tools; the old names would admit a tool that also acts toward others.
    const { resolveHarperTools } = await import("../harper/tools/registry");
    return mailStartedHarperToolNames(inputs, resolveHarperTools({ channel: "web_chat", delegated: false }).names);
  }
  const [{ careerChatToolNames }, { TALENT_TOOL_NAMES }] = await Promise.all([import("../llmTools"), import("@/lib/talentOnboarding/tools")]);
  return mailStartedToolNames(inputs, careerChatToolNames(), TALENT_TOOL_NAMES);
}
