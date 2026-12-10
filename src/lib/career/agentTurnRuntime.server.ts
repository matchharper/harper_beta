import type { TalentMessageRow } from "@/lib/talentOnboarding/models";
import { fetchTalentDocumentsByIds } from "@/lib/talentOnboarding/documentStore";
import { careerDocumentImages } from "@/lib/talentOnboarding/documentImages.server";
import { formatLatestCareerSearch, readSearchHistory } from "./resources/searchHistory";
import { record } from "./resources/types";
import { listCoverage } from "@/lib/career/listCoverage";
import { appendCareerExecutionObservation } from "./executionHistory";
import { stripPostgresUnsafeCharsDeep } from "@/lib/textSanitization";
import { observeCareerDependency, readCareerEventContext } from "./work/events";
import { readWorkContext } from "./work/store";
import { formatCareerActionItemResponse } from "./actionItems";
import { ashleyInboxMailForModel, isAshleyInboxMail } from "./mailStartedTurn";
import { CareerAgentReplyUnavailable } from "./agentReplyError";
import { scheduledEmailWasSent } from "./background/emailCompletion";
export { CareerAgentReplyUnavailable } from "./agentReplyError";
import { createCareerCapabilityTurn } from "./capabilities/server";
import { CareerReplyContinuation, type CareerAgentRuntimeState, type CareerReplyCheckpoint } from "./capabilities/runtime";
import { careerCheckpointIsReady } from "./agentContinuation";
import { formatTalentMessageContentForModel } from "./messageForModel";
import { fitCareerInputForModel } from "./modelInputFit";
import { formatLlmDateTime, PROMPT_TIME_ZONE } from "@/lib/llm/promptDateTime";
import { normalizeCareerHandbookLeases } from "./handbooks/registry";
import { matchingIndexForTurn, selectedMatchingForMessages, prepareMatchingWorkContext } from "./matching/workContext";
import { readNoteIndexContext } from "./notes/context";
import { readUpcomingTalentScheduleContext } from "./meetings/server";
import { readCareerScheduleFollowIndex } from "./schedules/server";
import { careerTurnIsStopped, cancelCareerTurnWork, CareerTurnCancelled, watchCareerTurnCancellation } from "./turnCancellation.server";
import { CAREER_TURN_STOP_FACT, isCareerTurnStopped } from "./turnCancellation";
import { createCareerInputInbox, createCareerWorkInbox, formatCareerInboxMessages, readCareerInbox, type CareerInboxSnapshot } from "./work/inbox";
import { readTalentDocumentMetadataPage } from "@/lib/talentOnboarding/documentTool";
import type { ExternalOperation } from "./externalOperations/store";
import { readSelectedOpportunityContext } from "./selectedOpportunityContext.server";
import { readInternalProposalContext } from "./internalSelections";
import { readCareerResourceValue } from "./promptReadCache.server";
import { callCareerChatRpc } from "./chatPersistence.server";
import type { CareerFinalMessage } from "./assistantMessageWriter";
import { prepareHarperInput, type PrepareHarperInputArgs } from "./harper/input";
import { careerDevSkillsForMessages } from "./devSkill";
import { renderSkillBodies } from "./skills";

/** What the caller knows about a Harper reply; the claim adds resume state and the work bundle. */
export type HarperTurnRequest = Omit<PrepareHarperInputArgs, "admin" | "userId" | "conversationId" | "replyId" | "resume">;

export type PrepareCareerAgentTurnArgs = Omit<
  Parameters<typeof createCareerCapabilityTurn>[0],
  "agentState" | "persistCompletion" | "resume" | "checkpoint"
> & {
  resourceContextRead?: Promise<string>;
  scheduledMatchingIds?: string[];
  scheduledResearchMatchingId?: string;
  workContextRead?: ReturnType<typeof readWorkContext>;
  claimedInbox?: { claimId: string; state: CareerAgentRuntimeState };
  initialInboxSnapshot?: CareerInboxSnapshot;
  agentReplyId?: string;
  workId?: string;
  workRevision?: number;
  /** The delegated work this run carries; its work inbox moves the revision forward when the work changes (chatTurn). */
  liveWork?: { id: string; revision: number };
  inboxId?: string;
  onInvocationCompleted?: (nextInvocationId: string | null, completionEmail?: boolean) => void;
  invocationBrowserReturns?: unknown[];
  updateConversationOnComplete?: boolean;
  backgroundRunId?: string;
  sourceMessageCursor?: number;
  /** Called after the exact provider transcript has been durably saved. */
  onCheckpoint?: (checkpoint: CareerReplyCheckpoint) => Promise<void>;
  /** Run this reply on the Harper runtime. A reply saved by the previous runtime resumes on it. */
  harperTurn?: HarperTurnRequest;
};

export async function readCareerContinuationUserContext(args: Pick<PrepareCareerAgentTurnArgs, "admin" | "userId" | "conversationId" | "sourceMessage" | "sourceMessageCursor" | "promptArgs">) {
  const cursor = args.sourceMessage?.id ?? args.sourceMessageCursor;
  if (cursor === undefined) return "";
  const rows: Array<{ id: number; content: string; created_at: string; message_type: string; payload: any }> = [];
  let after = cursor;
  // Page below the Data API row limit, without dropping older unconsumed input.
  while (true) {
    const { data, error } = await args.admin.from("talent_messages")
      .select("id,content,created_at,message_type,payload")
      .eq("user_id", args.userId).eq("conversation_id", args.conversationId)
      .eq("role", "user").gt("id", after)
      .or("payload->>hidden.is.null,payload->>hidden.neq.true")
      .order("id", { ascending: true }).limit(500);
    if (error) throw error;
    rows.push(...(data ?? []) as typeof rows);
    if (!data || data.length < 500) break;
    after = data[data.length - 1].id;
  }
  if (!rows.length) return "";
  return [
    `User messages after invocation cursor ${cursor}, received while this work was unfinished. Times use ${PROMPT_TIME_ZONE}. Read changes or cancellations relevant to the original work together with its saved execution results; separate requests retain their own message identities.`,
    ...rows.map(row => {
      // Ordinary user prose is immutable evidence. Artifact clicks use the
      // shared projection, which preserves the exact selected action and values.
      const content = row.message_type === "chat" || row.message_type === "mail"
        // Only the person's own text is fitted, so the Ashley frame, her mail and the roles it named stay whole.
        ? [isAshleyInboxMail(row) ? ashleyInboxMailForModel(fitCareerInputForModel(row.content ?? ""), row.payload) : fitCareerInputForModel(row.content ?? ""), formatCareerActionItemResponse(row.payload),
          ...(isCareerTurnStopped(row.payload) ? [CAREER_TURN_STOP_FACT] : [])].filter(Boolean).join("\n")
        : formatTalentMessageContentForModel(row, {
            includeCreatedAt: false, timeZone: args.promptArgs.timeZone,
            preferredLocale: args.promptArgs.currentPreferences?.preferredLocale,
          });
      return `User message ${row.id} (${formatLlmDateTime(row.created_at)}):\n${content}`;
    }),
  ].join("\n\n");
}

/** Existing resource references and their last recorded state, without document bodies. */
export async function readCareerAgentResourceContext(args: Pick<PrepareCareerAgentTurnArgs, "admin" | "userId" | "conversationId" | "workId">) {
  const [forms, matching, schedules, profiles, appointments, documents, internalProposals, history, notes] = await Promise.allSettled([
    readCareerResourceValue(args.userId, `forms:${args.conversationId}`, async () => {
      const result = await (args.admin.rpc as any)("read_open_career_forms", { p_user_id: args.userId, p_conversation_id: args.conversationId });
      if (result.error) throw result.error;
      return result;
    }),
    matchingIndexForTurn(args).then(index => index.text),
    readCareerScheduleFollowIndex(args),
    readCareerResourceValue(args.userId, "profile-index", async () => {
      const result = await (args.admin.from as any)("talent_profiles").select("id,title,current_revision,is_default")
        .eq("talent_id", args.userId).eq("is_archived", false).order("is_default", { ascending: false }).limit(6);
      if (result.error) throw result.error;
      return result;
    }),
    readUpcomingTalentScheduleContext(args),
    readCareerResourceValue(args.userId, "document-index", () => readTalentDocumentMetadataPage({ ...args, input: {} })),
    readInternalProposalContext(args),
    readSearchHistory(args, { limit: 1 }),
    // Notes change within requests without a resource revision, so they are read fresh.
    readNoteIndexContext(args),
  ]);
  const lines: string[] = [];
  if (history.status === "fulfilled" && history.value.searches.length) {
    lines.push(formatLatestCareerSearch(history.value.searches[0]));
  }
  lines.push(internalProposals.status === "fulfilled" ? internalProposals.value
    : "Selected Harper-connected proposals could not be read; availability is unknown. read_recommended_opportunities can read them.");
  lines.push(appointments.status === "fulfilled"
    ? appointments.value
    : "Upcoming appointments could not be read; their absence is unknown.");
  for (const index of [matching, schedules]) if (index.status === "fulfilled" && index.value) lines.push(String(index.value));
  lines.push(notes.status === "fulfilled" ? notes.value : "Your notes could not be read; read_notes can list them.");
  if (documents.status === "fulfilled") {
    lines.push(`Saved documents (${listCoverage(documents.value.rows.length, documents.value.hasMore)}; primary resume first; read_document for content):`,
      ...documents.value.rows.map(row => `- document_id ${row.id}; ${row.file_name}; ${row.kind}${row.revision != null ? `; revision ${row.revision}` : ""}${row.is_primary ? "; primary" : ""}${row.description ? ` — ${row.description}` : ""}`));
    if (documents.value.hasMore) lines.push(`More documents; list_documents offset ${documents.value.nextOffset}.`);
  } else lines.push("Saved document index could not be read; document availability is unknown.");
  if (profiles.status === "fulfilled" && !profiles.value.error) {
    lines.push(`Profiles (${listCoverage(Math.min(profiles.value.data?.length ?? 0, 5), (profiles.value.data?.length ?? 0) > 5)}):`, ...(profiles.value.data ?? []).slice(0, 5).map((row: any) =>
      `- profile ${row.id}, revision ${row.current_revision}; ${row.title}; ${row.is_default ? "default" : "private version"}`));
    if ((profiles.value.data?.length ?? 0) > 5) lines.push("More versions exist; list_profiles retrieves the next page.");
  }
  if (forms.status === "fulfilled" && !forms.value.error) {
    const all = (forms.value.data ?? []).map((row: any) => ({ id: row.id, ...row.payload }));
    const belongs = (row: any) => row.relatedRefs?.some((ref: any) => ref.type === "work" && ref.id === args.workId);
    const rows = args.workId ? all.filter(belongs) : all;
    const seen = new Set<string>();
    const entries: string[] = [];
    for (const row of rows) {
      const id = String(row.formId ?? row.id);
      if (seen.has(id)) continue;
      seen.add(id);
      if (row.hidden === "true" || row.hidden === true) continue;
      entries.push(`- formId ${id}, revision ${row.revision}${row.title ? `: ${row.title}` : ""}`);
    }
    lines.push(`Unresolved forms${args.workId ? " for this work" : " in this conversation"} (${listCoverage(Math.min(entries.length, 20), entries.length > 20)}):`, ...entries.slice(0, 20));
    if (entries.length > 20) lines.push("More unresolved forms exist; use suggest_form list/read when needed.");
  }
  return lines.join("\n");
}

/** Deliver the finished receipt for the exact run this transcript was waiting on.
 * Append an observation; never rewrite the original running tool result.
 */
async function appendBrowserContinuationResults(args: Pick<PrepareCareerAgentTurnArgs, "admin" | "userId" | "conversationId" | "workId">, resume: CareerReplyCheckpoint) {
  const pending = (resume.waitFor ?? []).filter(work => ["browser_run", "browser_control"].includes(work.kind));
  if (!pending.length) return resume;
  const { formatBrowserToolResult, formatBrowserSessionResult } = await import("./browser/tool");
  const { closedRunAlternatives } = await import("./browser/closedPostingAlternatives.server");
  const { readOperation } = await import("./externalOperations/store");
  const consumed = new Set<string>();
  for (const kind of ["browser_run", "browser_control"] as const) {
    const waits = pending.filter(work => work.kind === kind);
    if (!waits.length) continue;
    let query = (args.admin.from as any)("talent_external_operations").select("*")
      .eq("user_id", args.userId).eq("conversation_id", args.conversationId)
      .eq("kind", kind === "browser_run" ? kind : "browser_session").in("id", waits.map(work => work.id));
    if (args.workId) query = query.eq("request->>work_id", args.workId);
    const { data, error } = await query;
    if (error) throw error;
    for (const wait of waits) {
      const operation = (data as ExternalOperation[] | null)?.find(row => row.id === wait.id);
      if (operation && kind === "browser_run" && ["reserved", "preparing", "dispatching", "capacity_wait", "running", "cancelling"].includes(operation.status)) continue;
      const currentId = kind === "browser_control" ? operation?.provider_refs?.current_execution_id : undefined;
      const current = typeof currentId === "string" ? await readOperation(args, currentId) : null;
      const observation = !operation ? `Browser execution ${wait.id} is unavailable. Completion has not been established.`
        : kind === "browser_control" ? formatBrowserSessionResult(operation, current?.parent_id === operation.id ? [current] : [])
        : [formatBrowserToolResult([operation]), await closedRunAlternatives(args, operation)].filter(Boolean).join("\n\n");
      resume = appendCareerExecutionObservation(resume, wait.toolCallId, observation);
      consumed.add(wait.id);
    }
  }
  return { ...resume, waitFor: resume.waitFor?.filter(work => !consumed.has(work.id)) };
}

/** One claim covers a logical delivered reply, including any request continuations. */
export async function prepareCareerAgentTurn(args: PrepareCareerAgentTurnArgs) {
  const replyId = args.agentReplyId ?? args.replyId ??
    (args.sourceMessage ? `message:${args.sourceMessage.id}` : crypto.randomUUID());
  const claimId = args.claimedInbox?.claimId ?? crypto.randomUUID();
  const identity = {
    p_user_id: args.userId,
    p_conversation_id: args.conversationId,
    p_reply_id: replyId,
    p_claim_id: claimId,
  };
  // These RPCs are server-only and perform ownership and claim CAS checks.
  const rpc = async (name: string, extra: Record<string, unknown> = {}) => {
    const { data, error } = await (args.admin.rpc as any)(args.workId ? "career_work_runtime" : name, args.workId ? {
      ...identity, p_work_id: args.workId, p_action: name.split("_")[0], p_value: extra,
    } : { ...identity, ...extra });
    if (error) throw error;
    return data;
  };
  const claim = args.claimedInbox ? { accepted: true, state: args.claimedInbox.state } : await (args.inboxId ? (async () => {
    const { data, error } = await (args.admin.rpc as any)("claim_career_inbox", {
      p_user_id: args.userId, p_conversation_id: args.conversationId,
      p_invocation_id: args.inboxId, p_claim_id: claimId,
    });
    if (error) throw error;
    return data;
  })() : rpc("claim_career_agent_turn")) as {
    accepted: boolean; completed?: boolean; state: CareerAgentRuntimeState;
  };
  if (!claim?.accepted) throw new CareerAgentReplyUnavailable(replyId, claim?.completed === true);

  // A delegated run reads changes to its work at its next step (work inbox below), so a newer revision is input for it,
  // not a reason to end it; a cancelled work still ends it.
  const workInboxRun = Boolean(args.workId && args.liveWork && !args.inboxId);
  const scope = { admin: args.admin, userId: args.userId, conversationId: args.conversationId,
    sourceMessageId: args.sourceMessage?.id, replyId, workId: args.workId, workRevision: workInboxRun ? undefined : args.workRevision };
  const cancellation = watchCareerTurnCancellation(scope, args.abortSignal);
  args = { ...args, abortSignal: cancellation.signal, checkCancellation: cancellation.check };
  let finished = false;
  let released = false;
  let executionRecord: (() => unknown) | undefined;
  const release = async () => {
    cancellation.dispose();
    if (finished || released) return;
    if (await careerTurnIsStopped(scope)) {
      await cancelCareerTurnWork(scope);
      const record = executionRecord?.() ?? { version: 2, mode: args.mode, activated: [], used: [], offered: [] };
      const result = await rpc("finish_career_agent_turn", {
        p_record: { ...record as object, replyId, status: "cancelled", injectedHandbooks: [], loadedHandbooks: [] },
        p_handbooks: claim.state.handbooks ?? [],
      });
      if (result === true) released = true;
      return;
    }
    const result = await rpc("release_career_agent_turn");
    // A newer owner must not be released by this request.
    if (result === true) released = true;
  };
  try {
    await cancellation.check();
    const previous = claim.state.previous;
    const saved = claim.state.checkpoint?.replyId === replyId ? claim.state.checkpoint : undefined;
    if (args.promptArgs.scheduledWork && args.backgroundRunId && await scheduledEmailWasSent({
      admin: args.admin, userId: args.userId, runId: args.backgroundRunId, checkpoint: saved,
    })) {
      await cancellation.check();
      if (await rpc("finish_career_background_reply", { p_run_id: args.backgroundRunId }) !== true)
        throw new Error("Career reply claim lost after email delivery");
      finished = true;
      cancellation.dispose();
      throw new CareerAgentReplyUnavailable(replyId, true);
    }
    if (saved?.waitFor?.some(work => work.kind === "internal_evaluation")) {
      // Never replay a transcript from the removed model-visible scoring API.
      const done = await rpc("finish_career_agent_turn", {
        p_record: { ...saved.record, replyId, status: "cancelled", injectedHandbooks: [], loadedHandbooks: [] },
        p_handbooks: claim.state.handbooks ?? [],
      });
      if (done !== true) throw new Error("Career reply claim lost during contract retirement");
      finished = true;
      cancellation.dispose();
      throw new CareerAgentReplyUnavailable(replyId, true);
    }
    args = { ...args, sourceMessageCursor: args.sourceMessageCursor ?? saved?.continuation?.sourceMessageCursor };
    // Carried guide counters may have advanced while this transcript was queued.
    // Only loads authored inside this unfinished reply retain their own lease.
    const resumedBooks = new Map(normalizeCareerHandbookLeases(args.backgroundRunId ? saved?.handbooks : claim.state.handbooks).map(book => [book.id, book]));
    for (const book of normalizeCareerHandbookLeases(saved?.handbooks)) {
      if (saved?.record.loadedHandbooks?.includes(book.id)) resumedBooks.set(book.id, book);
    }
    let resume = saved ? { ...saved, handbooks: [...resumedBooks.values()] } : undefined;
    // A run that stopped partway resumes from the revision it had read: a change made since then is still new input.
    if (workInboxRun && typeof saved?.workRevision === "number" && saved.workRevision < args.liveWork!.revision)
      args.liveWork!.revision = saved.workRevision;
    // A reply resumes on the runtime that started it, so its transcript keeps the tools it called.
    const harperTurn = args.harperTurn && (!saved || saved.harper?.contract === "harper_v1") ? args.harperTurn : undefined;
    // The claimed checkpoint owns readiness. Observe its exact dependency
    // before resuming the saved transcript.
    const dependencyState = resume
      ? careerCheckpointIsReady(args.admin, args.userId, resume).then(ready => !ready)
      : Promise.resolve(args.resumeDependenciesPending);
    const [resourceIndex, laterUserMessages, delegatedContext, inboxSnapshot, resumeDependenciesPending] = await Promise.all([
      // Harper reads the same indexes from its workspace files.
      harperTurn ? Promise.resolve("") : args.resourceContextRead ?? dependencyState.then(() => readCareerAgentResourceContext(args)),
      !args.inboxId && (resume || args.agentReplyId)
        ? readCareerContinuationUserContext(args) : Promise.resolve(""),
      args.workContextRead ?? readWorkContext(args, args.workId, args.claimedInbox?.state),
      args.inboxId ? (args.initialInboxSnapshot ?? readCareerInbox(args, args.inboxId)) : Promise.resolve(undefined),
      dependencyState,
    ]);
    if (resumeDependenciesPending && (resume?.waitFor?.some(work => ["browser_run", "browser_control", "external_capacity"].includes(work.kind)) || (inboxSnapshot && !inboxSnapshot.messages.length && !inboxSnapshot.events?.length)))
      throw new CareerReplyContinuation(resume!);
    if (resume) resume = await appendBrowserContinuationResults(args, resume);
    const knownWorkRevisions = new Map(delegatedContext.works.map(work => [work.id, work.revision]));
    let selectedMessages: Array<{ role: string; payload?: unknown }> =
      inboxSnapshot?.messages.length ? inboxSnapshot.messages : args.sourceMessage ? [args.sourceMessage] : [];
    // A restarted inbox returns only its undelivered messages. Recover the actual
    // input selections, including later inputs admitted after its original source.
    if (resume && inboxSnapshot && !inboxSnapshot.messages.length && inboxSnapshot.deliveredIds.length > 1) {
      const { data, error } = await args.admin.from("talent_messages").select("role,selectedMatchingId:payload->>selectedMatchingId")
        .eq("user_id", args.userId).eq("conversation_id", args.conversationId).eq("role", "user")
        .in("id", inboxSnapshot.deliveredIds);
      if (error) throw error;
      selectedMessages = (data ?? []).map(message => ({ role: message.role, payload: { selectedMatchingId: message.selectedMatchingId } }));
    }
    const selected = selectedMatchingForMessages(selectedMessages);
    const workContextRead = prepareMatchingWorkContext(args, {
      selected: args.scheduledMatchingIds ?? selected.ids,
      acceptedMatchingId: args.backgroundRunId ? args.scheduledResearchMatchingId : selected.unambiguous,
      resumed: resume?.record.toolResults,
      previous: previous?.toolResults,
      allowConversationFallback: !args.backgroundRunId && !args.workId,
      workspacePaths: Boolean(harperTurn),
    });
    const selectedOpportunityRead = !args.inboxId && args.sourceMessage
      ? readSelectedOpportunityContext({ ...args, messages: [args.sourceMessage], knownWorkRevisions }) : "";
    const harperRead = harperTurn ? prepareHarperInput({
      ...harperTurn,
      admin: args.admin, userId: args.userId, conversationId: args.conversationId,
      replyId, resume: saved?.harper && {
        ...saved.harper,
        workspace: saved.harper.workspace ?? saved.systemBlocks?.find(block => block.key === "workspace")?.text,
      },
      delegated: harperTurn.delegated ?? Boolean(args.workId),
    }, Promise.all([workContextRead, selectedOpportunityRead]).then(async ([workContext, selectedOpportunityContext]) => {
      const matchingIds = workContext.matchingIds();
      // A request for more opportunities starts from its search's remaining candidates.
      const searchCandidates = harperTurn.event.scenario === "search_external" ? await readSearchCandidates(args, matchingIds[0]) : "";
      return {
        activeGoal: workContext.researchMatchingId() ?? (matchingIds.length === 1 ? matchingIds[0] : undefined),
        sections: [
          ...(harperTurn.workBundle ?? []),
          ...workContext.blocks().map(block => block.text), searchCandidates,
          // A delegated task's event already carries its task, sources and the other work.
          harperTurn.event.kind === "delegated_task" ? "" : delegatedContext.text, laterUserMessages, selectedOpportunityContext,
        ].filter(Boolean),
      };
    })) : undefined;
    const [workContext, selectedOpportunityContext, harper] = await Promise.all([workContextRead, selectedOpportunityRead, harperRead]);
    const saveCheckpoint = async (raw: CareerReplyCheckpoint, check = true) => {
      if (check) await cancellation.check();
      else cancellation.signal.throwIfAborted();
      // Tool results can quote a page or file with NUL; jsonb refuses the whole checkpoint then (#95). A delegated run
      // records the revision of its work it has read on every checkpoint, also one saved to wait for a browser run: a
      // change made while it waits is then still new input when it resumes.
      const checkpoint = stripPostgresUnsafeCharsDeep(workInboxRun ? { ...raw, workRevision: args.liveWork!.revision } : raw);
      if (args.inboxId) {
        const { data, error } = await (args.admin.rpc as any)("checkpoint_career_inbox", {
          p_user_id: args.userId, p_conversation_id: args.conversationId,
          p_invocation_id: args.inboxId, p_claim_id: claimId, p_checkpoint: checkpoint,
        });
        if (error) throw error;
        if (data !== true) throw new Error("Career input claim lost before checkpoint");
      } else if (await rpc("checkpoint_career_agent_turn", { p_checkpoint: checkpoint }) !== true) {
        throw new Error("Career reply claim lost before checkpoint");
      }
    };
    // A reply in a mail thread arrives as an event during the reply; what the run writes from it waits unconfirmed.
    const harperWorkspace = harper?.workspace;
    let observedMailEvent = Boolean(saved || delegatedContext.nextCursor ||
      inboxSnapshot?.events?.some(event => event.request.kind === "mail_event") ||
      delegatedContext.works.some(work => work.conversation_id === args.conversationId && work.status === "ready" &&
        record(work.request.waiting_on).kind === "gmail_thread"));
    const inputInbox = args.inboxId && inboxSnapshot ? createCareerInputInbox({
      read: () => readCareerInbox(args, args.inboxId!),
      // beforeCompletion has just checked Stop. The checkpoint RPC fences a
      // concurrent Stop or takeover by rechecking the claim under the lock.
      save: checkpoint => saveCheckpoint(checkpoint, false),
      readImages: async messages => (await Promise.all(messages.map(async message => {
        const payload = message.payload as { careerInputAction?: { documentIds?: string[] } } | null;
        const ids = payload?.careerInputAction?.documentIds;
        return ids?.length ? careerDocumentImages(await fetchTalentDocumentsByIds({
          admin: args.admin, userId: args.userId, documentIds: ids,
        })) : [];
      }))).flat(),
      readContext: async messages => (await Promise.all([
        readSelectedOpportunityContext({ ...args, messages, knownWorkRevisions }),
        workContext.newlySelected(messages),
        harperTurn?.channel === "web_chat" ? renderSkillBodies(careerDevSkillsForMessages(messages)) : "",
      ])).filter(Boolean).join("\n\n"),
      deliveredIds: inboxSnapshot.deliveredIds,
      deliveredEventIds: inboxSnapshot.deliveredEventIds,
      readEvents: events => {
        observedMailEvent ||= events.some(event => event.request.kind === "mail_event");
        return readCareerEventContext(args, events, source => harperWorkspace?.markExternalRead(source));
      },
      timeZone: args.promptArgs.timeZone, preferredLocale: args.promptArgs.currentPreferences?.preferredLocale,
    }) : workInboxRun ? createCareerWorkInbox({
      scope: args, work: args.liveWork!,
      // A resumed run already holds the messages its transcript received.
      sourceIds: saved?.inputMessageIds?.length ? saved.inputMessageIds : args.sourceMessage ? [args.sourceMessage.id] : [],
      save: checkpoint => saveCheckpoint(checkpoint, false),
      timeZone: args.promptArgs.timeZone, preferredLocale: args.promptArgs.currentPreferences?.preferredLocale,
    }) : undefined;
    const resources = [delegatedContext.text, resourceIndex, laterUserMessages, selectedOpportunityContext].filter(Boolean).join("\n\n");
    const appendResources = (instruction?: string | null) => [instruction, resources].filter(Boolean).join("\n\n");
    let finalCommitted = false;
    const turn = await createCareerCapabilityTurn({
      ...args,
      harper,
      adaptPromptBlocks: harper ? args.adaptPromptBlocks : blocks => {
        const withNotes = [...blocks, ...workContext.blocks()];
        return args.adaptPromptBlocks?.(withNotes) ?? withNotes;
      },
      observeMatchingResearch: workContext.observe,
      replyId,
      agentState: args.backgroundRunId ? { ...claim.state, handbooks: [] } : claim.state,
      inputInbox,
      observePendingWork: args.inboxId && args.sourceMessage ? dependency => observeCareerDependency({
        ...args, sourceMessageId: args.sourceMessage!.id, replyId,
      }, dependency) : undefined,
      resume,
      resumeDependenciesPending,
      // A resumed Harper reply keeps the event that woke it (its scenario's skills, its targets).
      continuation: (() => {
        const base = args.continuation ?? resume?.continuation ?? {
          channel: "career" as const,
          ...(args.sourceMessage ? { sourceMessageId: args.sourceMessage.id } : {}),
          ...(args.promptArgs.runtimeInstruction ? { runtimeInstruction: args.promptArgs.runtimeInstruction } : {}),
        };
        return harperTurn?.event && !base.harperEvent ? { ...base, harperEvent: harperTurn.event } : base;
      })(),
      promptArgs: { ...args.promptArgs, runtimeInstruction: appendResources(args.promptArgs.runtimeInstruction) },
      getPromptArgs: args.getPromptArgs ? () => {
        const current = args.getPromptArgs!();
        return { ...current, runtimeInstruction: appendResources(current.runtimeInstruction) };
      } : undefined,
      selectorInput: {
        messages: inboxSnapshot ? [
          ...(args.selectorInput?.messages ?? []),
          ...(inboxSnapshot.messages.length ? [{ role: "user" as const, content: formatCareerInboxMessages(inboxSnapshot.messages, {
            timeZone: args.promptArgs.timeZone, preferredLocale: args.promptArgs.currentPreferences?.preferredLocale,
          }) }] : []),
        ] : args.selectorInput?.messages ?? (args.sourceMessage ? [{ role: "user", content: args.sourceMessage.content }] : []),
        currentContext: args.selectorInput?.currentContext,
        previous: args.selectorInput?.previous ?? (previous ? {
          offeredCapabilities: previous.offered,
          toolResults: previous.toolResults,
          handbooks: previous.handbooks,
        } : undefined),
      },
      checkpoint: async (checkpoint) => {
        await saveCheckpoint(checkpoint);
        await args.onCheckpoint?.(checkpoint);
      },
      persistCompletion: async (record, handbooks) => {
        if (finalCommitted) return true;
        const completionStartedAt = Date.now();
        await cancellation.check();
        if (args.inboxId && args.onInvocationCompleted && !args.backgroundRunId) {
          const { data, error } = await (args.admin.rpc as any)("finish_career_chat_execution", {
            p_user_id: args.userId, p_conversation_id: args.conversationId, p_invocation_id: args.inboxId,
            p_claim_id: claimId, p_record: record, p_handbooks: handbooks,
            p_update_conversation: args.updateConversationOnComplete ?? false,
            p_observed_browser_returns: args.invocationBrowserReturns ?? [],
          });
          if (error) throw error;
          finished = true;
          args.onInvocationCompleted(data.nextInvocationId);
          console.info("[career-completion]", JSON.stringify({ replyId, elapsedMs: Date.now() - completionStartedAt }));
        } else {
          if (await (args.backgroundRunId
            ? rpc("finish_career_background_reply", { p_run_id: args.backgroundRunId })
            : rpc("finish_career_agent_turn", { p_record: record, p_handbooks: handbooks })) !== true)
            throw new Error("Career reply claim lost before completion");
          finished = true;
        }
        cancellation.dispose();
        return args.inboxId && args.onInvocationCompleted && !args.backgroundRunId ? true : undefined;
      },
    });
    executionRecord = () => turn.runtime.completedRecord();
    const getCompletionPayload = () => ({
      replyId,
      record: turn.runtime.completedRecord(),
      handbooks: turn.runtime.handbooks.afterDeliveredReply(),
    });
    const commitFinal = args.inboxId && args.onInvocationCompleted && !args.workId && !args.backgroundRunId
      ? async (message: CareerFinalMessage) => {
          cancellation.signal.throwIfAborted();
          const { record, handbooks } = getCompletionPayload();
          const completionStartedAt = Date.now();
          const result = await callCareerChatRpc<{
            stopped?: boolean;
            message: TalentMessageRow;
            nextInvocationId: string | null;
            completionEmail: boolean;
          }>(args.admin, "commit_career_chat_reply", {
            p_user_id: args.userId, p_conversation_id: args.conversationId, p_invocation_id: args.inboxId,
            p_claim_id: claimId, p_record: record, p_handbooks: handbooks, p_message: message,
            p_update_conversation: args.updateConversationOnComplete ?? false,
            p_observed_browser_returns: args.invocationBrowserReturns ?? [],
          });
          if (!result) return undefined;
          if (result.stopped) throw new CareerTurnCancelled();
          finalCommitted = finished = true;
          cancellation.dispose();
          args.onInvocationCompleted!(result.nextInvocationId ?? null, result.completionEmail);
          console.info("[career-completion]", JSON.stringify({ replyId, elapsedMs: Date.now() - completionStartedAt }));
          return result.message;
        }
      : undefined;
    return { ...turn, harper, release, replyId, claimId, getCompletionPayload, commitFinal,
      hasMailToRearm: () => observedMailEvent, researchMatchingId: workContext.researchMatchingId, searchWorkSummary: workContext.searchWorkSummary, companiesRead: workContext.companiesRead };
  } catch (error) {
    await release().catch(releaseError => console.warn("[career-agent] release failed", { replyId, error: String(releaseError) }));
    throw error;
  }
}

/**
 * The material a request for more opportunities starts from (README 6.1 item 6): the best options this goal's search
 * has not yet recommended, as the start of its candidates.md shows them (the posting's summary, the company's facts,
 * what has passed between the person and the company), and what was recommended lately with their reactions.
 * Without a goal's search, the most recently searched matching (or the fact that none was run).
 */
export async function readSearchCandidates(args: Pick<PrepareCareerAgentTurnArgs, "admin" | "userId" | "promptArgs">, matchingId: string | undefined) {
  const [{ readRecentRecommendations }, { data }] = await Promise.all([
    import("./background/periodicInput"),
    args.admin.from("talent_setting").select("blocked_companies").eq("user_id", args.userId).maybeSingle(),
  ]);
  const blocked: string[] = (data?.blocked_companies ?? []).map((name: unknown) => String(name ?? "").trim().toLowerCase()).filter(Boolean);
  const candidates = matchingId
    ? readGoalCandidates({ admin: args.admin, userId: args.userId, matchingId, blocked,
      timeZone: args.promptArgs.timeZone || "Asia/Seoul", locale: args.promptArgs.currentPreferences?.preferredLocale ?? null })
    : import("./reengagementOpportunities").then(({ readCareerReengagementOpportunities }) => readCareerReengagementOpportunities({
      admin: args.admin, userId: args.userId, blockedCompanies: data?.blocked_companies ?? [],
      heading: "## Candidates not yet recommended (times: Asia/Seoul)", compact: true,
    }));
  const [text, recent] = await Promise.all([
    candidates.catch(() => "Saved search results could not be read for this request. Whether there are candidates is unknown; the opportunity tools can read current facts."),
    readRecentRecommendations(args.admin, args.userId, new Date()),
  ]);
  return [text, recent.length ? ["## Recommended to them recently (newest first)", ...recent.map(line => `- ${line}`)].join("\n") : ""]
    .filter(Boolean).join("\n\n");
}

async function readGoalCandidates(args: { admin: PrepareCareerAgentTurnArgs["admin"]; userId: string; matchingId: string; blocked: string[]; timeZone: string; locale: string | null }) {
  const [{ readLeadingOpenOptions, withOptionDetails }, { CANDIDATE_DETAIL_OPTIONS }, { workspaceDeps }] = await Promise.all([
    import("./workspace/candidates"), import("./workspace/adapters/notes"), import("./workspace/deps"),
  ]);
  // Blocked companies are matched the way search leaves them out (a name containing what they blocked).
  const options = (await readLeadingOpenOptions(args.admin as never, { ...args, count: CANDIDATE_DETAIL_OPTIONS }))
    .filter(option => !args.blocked.some(name => (option.ref?.companyName ?? "").toLowerCase().includes(name)));
  if (!options.length) return "## Options this goal's search has not yet recommended\nNone among its best options; candidates.md lists every option it evaluated.";
  const details = await workspaceDeps({}).poolOptionDetails(args.admin as never, { userId: args.userId, options, locale: args.locale });
  const blocks = options.map((option, index) => {
    const lines = withOptionDetails(option, details[index] ?? []).split("\n");
    return [lines[0], ...lines.slice(1).map(line => `  ${line}`)].join("\n");
  });
  // candidates.md shows these same options from its line 6 (title, counts, a blank line, a blank line, the heading).
  const nextLine = 6 + blocks.reduce((sum, block) => sum + block.split("\n").length, 0);
  return [
    `## Options this goal's search has not yet recommended: the first ${options.length}, best first`,
    `They are the start of the "not yet recommended" part of its candidates.md (its lines 6–${nextLine - 1}); reading it from offset ${nextLine} continues after them.`,
    ...blocks,
  ].join("\n");
}
