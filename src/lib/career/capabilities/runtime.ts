import { careerExecutionEnvironment } from "../executionEnvironment";
import { CareerKeptReplyEnd } from "../keptReply";
import { captureCareerExecution } from "../executionHistory";
import { stripPostgresUnsafeCharsDeep } from "@/lib/textSanitization";
import { observedMatchingId, searchWorkOf } from "../matching/focus";
import { captureCareerResearch } from "../researchHistory";
import { UPSERT_PLAN_TOOL_NAME } from "../turnPlan";
import { reportToolDiagnostic } from "@/lib/llm/toolExecution";
import { formatToolError, throwIfToolControlError, TOOL_RUNTIME_CONTROL } from "@/lib/llm/toolError";
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import type { CareerBlockPlacement } from "../prompts/promptCaching";
import { buildCareerConversationPromptPlan } from "../prompts/conversationPlan";
import {
  CAREER_CAPABILITIES,
  CAREER_CAPABILITY_LOADER,
  type CareerCapabilityId,
  type CareerCapabilityMode,
} from "./registry";
import {
  resolveCareerCapabilities,
  type ResolvedCareerCapabilities,
} from "./resolver";
import type { CareerCapabilityTurnRecord } from "./lease";
import type { HarperCheckpointState } from "../harper/types";
import { CareerHandbookRuntime } from "../handbooks/runtime";
import { CAREER_HANDBOOK_LOADER, findCareerHandbook, isCareerHandbookAvailable, careerHandbookLoaderToolFor, renderCareerHandbookCatalog, type CareerHandbookId, type CareerHandbookLease } from "../handbooks/registry";
import { orderCareerPromptBlocksForCaching } from "../prompts/promptCaching";
import { careerPromptText } from "../prompts/promptExperiment";
import type { CareerPreloadSelection, CareerToolUseFact } from "./decisions";
import { withCareerGmailConnectionDescription } from "../gmailToolSelection";
import {
  setCareerCapabilityUsageStep,
  withLlmUsageContext,
  type LlmUsageContext,
} from "@/lib/llm/usageContext";

export type CareerCapabilityPromptArgs = Parameters<
  typeof buildCareerConversationPromptPlan
>[0];
export type CareerCapabilityStep = ResolvedCareerCapabilities & {
  systemBlocks: ReturnType<
    typeof buildCareerConversationPromptPlan
  >["promptBlocks"];
  handbooks: CareerHandbookLease[];
};

export type CareerAgentRuntimeState = {
  version: 1;
  completedSequence: number;
  activeReply?: { replyId: string; claimId: string; expiresAt: string } | null;
  handbooks: CareerHandbookLease[];
  previous?: CareerCapabilityTurnRecord;
  checkpoint?: CareerReplyCheckpoint;
  completedReplyIds?: Record<string, number>;
};
export type CareerReplyCheckpoint = {
  executionEnvironment?: string;
  version: 1;
  checkpointId: string;
  replyId: string;
  transport: "anthropic" | "chat";
  model?: string;
  messages: unknown[];
  systemBlocks: Array<{ key?: string; text: string; cacheable?: boolean; placement?: CareerBlockPlacement }>;
  tools: TalentChatTool[];
  capabilityIds: CareerCapabilityId[];
  handbooks: CareerHandbookLease[];
  record: CareerCapabilityTurnRecord;
  waitFor?: CareerDeferredWork[];
  /** Authenticated input rows included in this exact provider transcript. */
  inputMessageIds?: number[];
  inputEventIds?: string[];
  /** A delegated run: the revision of its work it had read when this was saved (work inbox, work/inbox.ts). */
  workRevision?: number;
  /** Harper runtime only: the run's read ledger and offloaded results (docs/harper-redesign B5, B8). */
  harper?: HarperCheckpointState;
  /** Words this reply wrote alongside its tool calls. An email reply sends them, in order, before its last words. */
  shownText?: string[];
  /** Delivery ownership and original context required to recover an unpublished continuation. */
  continuation?: {
    assistantModel?: string;
    textChatModel?: import("../textChatModelConfig").CareerTextChatModelId;
    channel: "career" | "adapter" | "background";
    sourceMessageId?: number;
    backgroundRunId?: string;
    sourceMessageCursor?: number;
    emailReplyJobId?: string;
    runtimeInstruction?: string;
    noMessageMarker?: string;
    /** Harper runtime: the event that woke the reply, so a resumed reply keeps it. */
    harperEvent?: unknown;
  };
};
export type CareerInputInbox = {
  append(messages: unknown[]): Promise<boolean>;
  messageIds(): number[];
  eventIds?(): string[];
  hasPending?(): Promise<boolean>;
  save(checkpoint: CareerReplyCheckpoint): Promise<void>;
};
/** Executor receipts, never a model's interpretation of the conversation. */
export type CareerDeferredWork = { kind: "external_evaluation" | "internal_evaluation" | "email_delivery" | "browser_run" | "browser_control" | "career_input" | "external_capacity" | "resource_operation"; id: string; toolCallId?: string };
export class CareerReplyContinuation extends Error {
  readonly [TOOL_RUNTIME_CONTROL] = true;
  constructor(readonly checkpoint: CareerReplyCheckpoint) { super("Career reply saved for continuation"); this.name = "CareerReplyContinuation"; }
}
export function isCareerReplyContinuation(error: unknown): error is CareerReplyContinuation {
  return error instanceof CareerReplyContinuation;
}

export function isSuccessfulCareerToolResult(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  if (result.ok === false || result.error || result.success === false)
    return false;
  if (
    typeof result.status === "string" &&
    [
      "error",
      "failed",
      "conflict",
      "unavailable",
      "not_connected",
      "reauth_required",
      "connection_required",
      "connection_expired",
      "temporarily_unavailable",
      "forbidden",
    ].includes(result.status)
  )
    return false;
  // Older read tools return a payload/modelOutput without an explicit ok flag.
  // Reaching this hook means the executor returned normally; thrown calls never refresh.
  return true;
}

/** Per-request execution facts only. No intent, consent, or semantic routing state. */
export class CareerCapabilityRuntime {
  readonly loaded: Set<CareerCapabilityId>;
  readonly activated = new Set<CareerCapabilityId>();
  readonly used = new Set<CareerCapabilityId>();
  readonly toolResults: CareerToolUseFact[] = [];
  readonly handbooks: CareerHandbookRuntime;
  readonly replyId: string;
  readonly maxToolCalls: number;
  readonly maxToolLoops: number;
  protected domainCalls = 0;
  protected loaderCalls = 0;
  protected stepCount = 0;
  private completionCount = 0;
  private readonly requestId: string;
  private gmailConnectionAvailable: boolean | undefined;
  protected readonly deferredWork = new Map<string, CareerDeferredWork>();
  constructor(
    readonly options: {
      mode: CareerCapabilityMode;
      eligibleTools: readonly TalentChatTool[];
      getEligibleTools?: () => readonly TalentChatTool[];
      promptArgs: () => CareerCapabilityPromptArgs;
      adaptPromptBlocks?: (blocks: CareerCapabilityStep["systemBlocks"]) => CareerCapabilityStep["systemBlocks"];
      remembered?: ReadonlySet<CareerCapabilityId>;
      preloads?: readonly CareerCapabilityId[];
      domainLimit?: number;
      allowLoaders?: boolean;
      replyId?: string;
      requestId?: string;
      handbooks?: readonly CareerHandbookLease[];
      selection?: CareerPreloadSelection;
      abortSignal?: AbortSignal;
      checkCancellation?: () => Promise<void>;
      deadlineAt?: number;
      resume?: CareerReplyCheckpoint;
      continuation?: CareerReplyCheckpoint["continuation"];
      checkpoint?: (checkpoint: CareerReplyCheckpoint) => Promise<void>;
      inputInbox?: CareerInputInbox;
      resumeDependenciesPending?: boolean;
      delegated?: boolean;
      observePendingWork?: (work: CareerDeferredWork) => Promise<void>;
      usageContext?: Omit<LlmUsageContext, "requestId">;
      refreshAfterTool?: (name: string, result: unknown, input?: Record<string, unknown>) => Promise<void>;
      onStep?: (data: Record<string, unknown>) => void;
      onModelTurn?: (turn: number, phase: "started" | "returned" | "failed", model?: string) => void;
      onEvent?: (data: Record<string, unknown>) => void;
    }
  ) {
    this.requestId = options.requestId ?? crypto.randomUUID();
    const loadableIds = new Set(
      resolveCareerCapabilities({
        eligibleTools: options.eligibleTools,
        mode: options.mode,
        loaded: new Set(),
      }).loadableIds
    );
    this.replyId = options.replyId ?? crypto.randomUUID();
    const background = Boolean(options.promptArgs().backgroundInvocation);
    this.handbooks = new CareerHandbookRuntime((options.resume?.handbooks ?? options.handbooks ?? []).filter(book => isCareerHandbookAvailable(book.id, background, options.promptArgs().scheduledWork)));
    this.handbooks.load((options.selection?.handbookIds ?? []).filter(id => isCareerHandbookAvailable(id, background, options.promptArgs().scheduledWork)), "selector");
    this.loaded = new Set((options.resume?.capabilityIds ?? []).filter(id => loadableIds.has(id)));
    if (options.delegated) this.loaded.add("delegation");
    for (const id of [...(options.preloads ?? []), ...(options.selection?.capabilityIds ?? [])]) {
      if (!loadableIds.has(id) || CAREER_CAPABILITIES.some(c => c.id === id && "manualOnly" in c && c.manualOnly)) continue;
      this.loaded.add(id);
      this.activated.add(id);
    }
    for (const id of options.resume?.record.activated ?? []) this.activated.add(id);
    for (const id of options.resume?.record.used ?? []) this.used.add(id);
    this.toolResults.push(...(options.resume?.record.toolResults ?? []));
    this.shown.push(...(options.resume?.shownText ?? []));
    for (const id of options.resume?.record.loadedHandbooks ?? []) {
      const book = findCareerHandbook(id);
      if (book) this.handbooks.loaded.add(book.id);
    }
    for (const id of options.resume?.record.injectedHandbooks ?? []) {
      const lease = this.handbooks.snapshot().find(book => book.id === id);
      if (lease) this.handbooks.markInjected([lease]);
    }
    // Execution duration and cancellation belong to the actual request/worker;
    // an arbitrary count cannot define whether delegated work is complete.
    this.maxToolCalls = Number.POSITIVE_INFINITY;
    this.maxToolLoops = Number.POSITIVE_INFINITY;
  }
  runWithUsageContext<T>(work: () => T): T {
    return withLlmUsageContext(
      { ...this.options.usageContext, requestId: this.requestId },
      work
    );
  }
  isInternalTool(name: string): boolean {
    return name === CAREER_CAPABILITY_LOADER || name === CAREER_HANDBOOK_LOADER;
  }
  get abortSignal() { return this.options.abortSignal; }
  get deadlineAt() { return this.options.deadlineAt; }
  get resumedModel() { return this.options.resume?.model; }
  get resumedTransport() { return this.options.resume?.transport; }
  resumedMessages(transport: CareerReplyCheckpoint["transport"]) {
    const resume = this.options.resume;
    if (resume && resume.transport !== transport) throw new Error("Career continuation transport must match its saved transcript");
    return resume?.messages;
  }
  /**
   * Whether a step's text is the reply itself once its calls all succeed, so the turn ends with that step. The
   * previous runtime always reads its receipts first; the Harper runtime overrides this.
   */
  closesReply(_calls: readonly { name: string; input: Record<string, unknown> }[]) { return false; }
  /**
   * Whether a closing step's text still stands as the reply when some of its calls ran and failed. The rest of the
   * reply then shows nothing more (career/llm.ts withKeptReply).
   */
  keepsReply(_callIds: readonly string[]) { return false; }
  /**
   * Whether these calls only record what a reply already shown says, so the turn can end once they all succeed
   * (harper/tools/reply.ts). The previous runtime never shows a reply before its calls.
   */
  recordsOnly(_calls: readonly { name: string; input: Record<string, unknown> }[]) { return false; }
  private readonly shown: string[] = [];
  /**
   * A channel that delivers the whole reply at once (an email reply) keeps the words written alongside tool calls
   * here; they stay with the reply's checkpoint, so a resumed reply still sends them.
   */
  showText(text: string) { this.shown.push(text); }
  get shownText(): readonly string[] { return this.shown; }
  private replyKept = false;
  private recordingAfterReply = false;
  /**
   * The reply's words are final; later steps take no new input (CareerKeptReplyEnd). After a reply call
   * (harper/tools/reply.ts) what follows is the work the reply says is being done, such as publishing what it brings,
   * so new input waits for the next reply instead of ending this one before that work.
   */
  markReplyKept(options: { recording?: boolean } = {}) {
    this.replyKept = true;
    if (options.recording) this.recordingAfterReply = true;
  }
  async shouldDeferToolCall() {
    // Both only read, so they run together; a Stop is answered first. After a reply call, new input waits for the
    // next reply (markReplyKept), so it holds back none of the work the reply said it was doing.
    const pending = this.deferredWork.size || this.recordingAfterReply ? undefined : this.options.inputInbox?.hasPending?.();
    pending?.catch(() => undefined);
    await this.options.checkCancellation?.();
    return this.deferredWork.size > 0 || ((await pending) ?? false);
  }
  deferredToolMessage() {
    return this.deferredWork.size
      ? "Not executed: an earlier tool is still running. Continue choosing actions after its result arrives."
      : "Not executed: new conversation input arrived. Read that input before choosing the next action.";
  }
  private initialCheckpointWrite?: Promise<void>;

  /** A fresh model request can stream while its input receipt is being saved.
   * Wait for it before returning any tool calls or committing a final reply. */
  protected get canOverlapInitialCheckpoint() { return false; }

  async beforeCompletion(step: CareerCapabilityStep, input: { transport: CareerReplyCheckpoint["transport"]; model?: string; messages: unknown[]; systemBlocks?: CareerReplyCheckpoint["systemBlocks"] }) {
    if (this.replyKept) {
      await this.options.checkCancellation?.();
      this.options.abortSignal?.throwIfAborted();
      if (this.deferredWork.size > 0 || (this.options.deadlineAt !== undefined && Date.now() >= this.options.deadlineAt)
        || (!this.recordingAfterReply && await this.options.inputInbox?.hasPending?.())) throw new CareerKeptReplyEnd();
    }
    // Accept new input without losing an unfinished tool's ownership or transcript. It is read while the
    // Stop check runs; a stopped reply throws before anything of it is saved.
    const appended = this.replyKept ? undefined : this.options.inputInbox?.append(input.messages);
    appended?.catch(() => undefined);
    await this.options.checkCancellation?.();
    this.options.abortSignal?.throwIfAborted();
    await appended;
    await this.initialCheckpointWrite;
    const shouldYield = this.deferredWork.size > 0 || (this.options.deadlineAt !== undefined && Date.now() >= this.options.deadlineAt);
    if (shouldYield || this.options.inputInbox) {
      const systemBlocks = input.systemBlocks ?? step.systemBlocks;
      const messages = this.canOverlapInitialCheckpoint && input.transport === "chat" && systemBlocks.length
        ? input.messages.map((message, index) => index === 0 && (message as { role?: string } | null)?.role === "system"
          ? { role: "system", content: "" } : message)
        : input.messages;
      const checkpoint: CareerReplyCheckpoint = { executionEnvironment: careerExecutionEnvironment(), version: 1, checkpointId: crypto.randomUUID(), replyId: this.replyId, ...input, messages, systemBlocks,
        tools: step.tools, capabilityIds: [...this.loaded], handbooks: this.handbooks.snapshot(), record: { ...this.completedRecord(), status: "in_progress" },
        continuation: this.options.continuation ?? this.options.resume?.continuation,
        ...this.checkpointExtras(),
        ...(this.shown.length ? { shownText: [...this.shown] } : {}),
        ...(this.options.inputInbox ? { inputMessageIds: this.options.inputInbox.messageIds(), inputEventIds: this.options.inputInbox.eventIds?.() ?? [] } : {}),
        ...(this.deferredWork.size ? { waitFor: [...this.deferredWork.values()] } : {}) };
      if (shouldYield) {
        if (!this.options.checkpoint) throw new Error("Career reply deadline reached without a continuation store");
        await this.options.checkpoint(checkpoint);
        throw new CareerReplyContinuation(checkpoint);
      }
      // Persist before the provider call, including completed tool results.
      // This does not publish a continuation while the executor still owns it.
      const write = this.options.inputInbox!.save(checkpoint);
      if (this.canOverlapInitialCheckpoint && !this.completionCount && !this.options.resume) {
        this.initialCheckpointWrite = write;
        void write.catch(() => undefined);
      } else {
        await write;
      }
    }
    this.handbooks.markInjected(step.handbooks);
  }
  /** Extra state a subclass keeps on the reply checkpoint. */
  protected checkpointExtras(): Partial<CareerReplyCheckpoint> {
    return {};
  }
  /** Scheduled work loads the recommendation-writing handbook matching the roles it read. */
  protected observeScheduledSources(name: string, result: unknown) {
    if (!this.options.promptArgs().scheduledWork || !isSuccessfulCareerToolResult(result)) return;
    // These are source facts returned by the role readers, not a classification
    // of the model's intended message. The same leases survive a suspended turn.
    const value = result as any;
    const sources = new Set([
      ...(name === "get_role_context" ? (value.roles ?? []).map((item: any) => item.role?.sourceType) : []),
      ...(name === "read_recommended_opportunities" ? (value.opportunities ?? []).map((item: any) => item.sourceType) : []),
      ...(["read_matching", "search_opportunities"].includes(name) ? [value.source, ...(value.memberships ?? []).map((item: any) => item.role?.source_type)] : []),
    ]);
    if (sources.has("internal")) this.handbooks.load(["internal_recommendation_writing"], "selector");
    if (sources.has("external")) this.handbooks.load(["external_recommendation_writing"], "selector");
  }
  async runCompletion<T>(
    step: CareerCapabilityStep,
    input: Parameters<CareerCapabilityRuntime["beforeCompletion"]>[1],
    work: (signal?: AbortSignal) => Promise<T>,
  ): Promise<T> {
    await this.beforeCompletion(step, input);
    const deadlineSignal = this.options.deadlineAt === undefined ? undefined
      : AbortSignal.timeout(Math.max(1, this.options.deadlineAt - Date.now()));
    const signals = [this.options.abortSignal, deadlineSignal].filter((signal): signal is AbortSignal => Boolean(signal));
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    const turn = ++this.completionCount;
    this.options.onModelTurn?.(turn, "started", input.model);
    try {
      const result = await work(signal);
      await this.initialCheckpointWrite;
      this.options.onModelTurn?.(turn, "returned", input.model);
      return result;
    } catch (error) {
      this.options.onModelTurn?.(turn, "failed", input.model);
      // A user cancellation never schedules more work. A request deadline only
      // interrupts the provider; the transcript contains all completed effects.
      this.options.abortSignal?.throwIfAborted();
      if (deadlineSignal?.aborted) await this.beforeCompletion(step, input);
      throw error;
    }
  }
  resolveStep(record = true): CareerCapabilityStep {
    const promptArgs = this.options.promptArgs();
    const experiment = promptArgs.channel === "chat" && promptArgs.isOnboardingDone && !promptArgs.backgroundInvocation
      ? promptArgs.promptExperiment : undefined;
    const eligibleTools = this.options.getEligibleTools?.() ?? this.options.eligibleTools;
    const resolved = resolveCareerCapabilities({
      eligibleTools: this.gmailConnectionAvailable !== undefined
        ? eligibleTools.map(tool => withCareerGmailConnectionDescription(tool, this.gmailConnectionAvailable))
        : eligibleTools,
      mode: this.options.mode,
      loaded: this.loaded,
      allowLoaders: this.options.allowLoaders,
      promptExperiment: experiment,
    });
    const baseBlocks = buildCareerConversationPromptPlan({
      ...promptArgs,
      ...(this.gmailConnectionAvailable !== undefined
        ? {
            gmailCapability: !this.gmailConnectionAvailable
              ? "not_connected" as const
              : resolved.eligibleNames.has("search_connected_gmail")
                ? "available" as const
                : "connected_but_unavailable_this_turn" as const,
          }
        : {}),
      capabilities: resolved,
    }).promptBlocks;
    // Resume authoring guidance is part of the document capability's input contract.
    // Supply it before the first writer call, including mid-turn capability loads.
    if (resolved.activeIds.includes("documents")) this.handbooks.load(["resume"], "selector");
    const handbooks = this.handbooks.snapshot();
    const assembledBlocks = orderCareerPromptBlocksForCaching([
      ...baseBlocks,
      ...(this.options.resume?.waitFor?.length ? [{
        key: "resumed_work", cacheable: false,
        text: [
          this.options.resumeDependenciesPending
            ? "New user input resumed this conversation while one or more recorded dependencies were still pending. Their earlier running receipts do not establish completion:"
            : baseBlocks.some(block => block.key === "career_main")
            ? "The original turn resumed. These recorded dependencies no longer block this invocation:"
            : "This is the resumed original turn after its recorded dependency stopped blocking it. The earlier queued/running tool receipt in the transcript is historical, not evidence that the work is still running now. Its outcome may be completed, partial, failed or cancelled. Read the current result through its ordinary read tool and continue the authorized work from that outcome; do not leave a completed dependency described as ongoing work. Resumption alone does not prove success.",
          ...this.options.resume.waitFor.map(work => `${work.kind}: ${work.id}`),
        ].join("\n"),
      }] : []),
      ...(resolved.offeredNames.has(CAREER_HANDBOOK_LOADER) ? [{ key: "handbook_catalog", text: renderCareerHandbookCatalog(Boolean(promptArgs.backgroundInvocation), promptArgs.scheduledWork), cacheable: false }] : []),
      ...this.handbooks.blocks().map(block => ({ ...block,
        text: careerPromptText(experiment, block.key, block.text),
      })).filter(block => block.text.trim()),
    ]);
    const systemBlocks = this.options.adaptPromptBlocks?.(assembledBlocks) ?? assembledBlocks;
    const tools = resolved.tools.map(tool => tool.function.name === CAREER_HANDBOOK_LOADER
      ? careerHandbookLoaderToolFor(Boolean(promptArgs.backgroundInvocation), promptArgs.scheduledWork) : tool);
    const step = { ...resolved, tools, systemBlocks, handbooks };
    if (record) {
      const metrics = {
        step: this.stepCount++,
        version: 1,
        isOnboardingDone: true,
        mode: this.options.mode,
        capabilities: resolved.activeIds,
        tools: resolved.tools.map((t) => t.function.name),
        systemChars: systemBlocks.reduce((n, b) => n + b.text.length, 0),
        schemaChars: JSON.stringify(resolved.tools).length,
        domainCalls: this.domainCalls,
        loaderCalls: this.loaderCalls,
        handbooks: handbooks.map(book => ({ id: book.id, version: book.version, remainingReplies: book.remainingReplies })),
        ...(experiment ? { promptExperiment: {
          variant: experiment.variant, sha256: experiment.sha256,
        } } : {}),
      };
      setCareerCapabilityUsageStep(metrics);
      this.options.onStep?.(metrics);
    }
    return step;
  }
  claimCall(name: string, step: CareerCapabilityStep): string | null {
    this.options.abortSignal?.throwIfAborted();
    const loader = this.isInternalTool(name);
    if (loader) this.loaderCalls++;
    else this.domainCalls++;
    const error = !step.offeredNames.has(name) ? "tool_not_offered" : null;
    if (error)
      this.options.onEvent?.({ event: "call_rejected", tool: name, error });
    return error;
  }
  load(input: Record<string, unknown>, step: CareerCapabilityStep, name = CAREER_CAPABILITY_LOADER) {
    if (name === CAREER_HANDBOOK_LOADER) {
      const ids = input.handbook_ids;
      if (!Array.isArray(ids) || !ids.every(id => isCareerHandbookAvailable(id, Boolean(this.options.promptArgs().backgroundInvocation), this.options.promptArgs().scheduledWork)))
        return { ok: false, error: "invalid_handbook_ids", modelOutput: "Handbook loading failed: choose the exact handbook IDs from the catalog." };
      this.handbooks.load([...new Set(ids)] as CareerHandbookId[], "manual");
      return { ok: true, loaded: ids, availableFrom: "next_response", modelOutput: this.handbooks.snapshot().filter(book => ids.includes(book.id)).map(book => {
        const body = findCareerHandbook(book.id)!.body;
        return `Loaded handbook ${book.id}, version ${book.version}, ${Array.from(body).length} characters. Available from the next model completion; ${book.remainingReplies} delivered replies remaining.`;
      }).join("\n") || "No handbook requested." };
    }
    const ids = input.capabilityIds;
    if (
      !Array.isArray(ids) ||
      !ids.every((id) => step.loadableIds.includes(id))
    ) {
      this.options.onEvent?.({
        event: "load_rejected",
        error: "invalid_capability_ids",
      });
      return {
        ok: false,
        error: "invalid_capability_ids",
        available: step.loadableIds,
      };
    }
    const unique = [...new Set(ids)] as CareerCapabilityId[];
    const alreadyLoaded = unique.filter((id) => step.activeIds.includes(id));
    for (const id of unique) {
      this.loaded.add(id);
      this.activated.add(id);
    }
    this.options.onEvent?.({ event: "loaded", loaded: unique, alreadyLoaded });
    return {
      ok: true,
      loaded: unique,
      alreadyLoaded,
      availableFrom: "next_response",
      modelOutput: `Loaded capabilities: ${unique.join(", ") || "none"}. Their tools and policies are available from the next model completion. Loading performs no external action and grants no user permission.`,
    };
  }
  shouldFinishAfterTool(name: string, input: Record<string, unknown>, result: unknown) {
    if (!this.options.promptArgs().scheduledWork || !result || typeof result !== "object" || !("status" in result) || result.status !== "sent") return false;
    return (name === "deliver_career_email" && ["deliver", "retry"].includes(String(input.action ?? "deliver"))) ||
      (name === "contact_user" && input.channel === "email");
  }
  async recordResult(
    name: string,
    result: unknown,
    step: CareerCapabilityStep,
    input: Record<string, unknown> = {},
    callId?: string,
  ) {
    this.observeScheduledSources(name, result);
    // A use_browser preparation list returns one continuation per started run; the reply waits for all of them.
    const pendingList = result && typeof result === "object" && "careerContinuations" in result && Array.isArray(result.careerContinuations)
      ? result.careerContinuations as CareerDeferredWork[]
      : result && typeof result === "object" && "careerContinuation" in result && result.careerContinuation
        ? [result.careerContinuation as CareerDeferredWork] : [];
    for (const pending of pendingList) {
      if (!pending || !["external_evaluation", "email_delivery", "browser_run", "career_input", "external_capacity", "resource_operation"].includes(pending.kind) || typeof pending.id !== "string") continue;
      if (this.options.observePendingWork && !["browser_run", "external_capacity"].includes(pending.kind)) await this.options.observePendingWork(pending);
      else this.deferredWork.set(`${pending.kind}:${pending.id}`, { ...pending, ...(callId ? { toolCallId: callId } : {}) });
    }
    // Connection failures remain visible facts; the executor checks access on
    // each call instead of removing Gmail abilities from the next model input.
    const status =
      result && typeof result === "object" && "status" in result
        ? result.status
        : null;
    if (["search_connected_gmail", "write_email"].includes(name)) {
      if (status === "connection_required" || status === "connection_expired")
        this.gmailConnectionAvailable = false;
      else if (["ok", "read", "succeeded", "permissions_required", "permissions_unknown"].includes(String(status)))
        this.gmailConnectionAvailable = true;
    }
    this.options.onEvent?.({
      event: "tool_result",
      tool: name,
      successful: isSuccessfulCareerToolResult(result),
    });
    const research = captureCareerResearch(name, input, result);
    const successful = isSuccessfulCareerToolResult(result);
    const matchingId = successful ? observedMatchingId(name, result) : undefined;
    const searchWork = searchWorkOf(name, result, input ?? {});
    const shown = result && typeof result === "object" && Array.isArray((result as { companiesShown?: unknown }).companiesShown)
      ? ((result as { companiesShown: unknown[] }).companiesShown).filter((id): id is string => typeof id === "string") : [];
    // The reply checklist is display state for this reply, not an execution fact
    // for later replies, recovery or capability selection.
    // The receipts quote external text; the record is saved to jsonb with the reply (#95).
    if (name !== UPSERT_PLAN_TOOL_NAME) this.toolResults.push(stripPostgresUnsafeCharsDeep({
      name, successful, ...(callId ? { callId } : {}), ...(typeof status === "string" ? { status } : {}),
      execution: captureCareerExecution(input, result),
      ...(research ? { research } : {}), ...(matchingId ? { matchingId } : {}), ...(shown.length ? { companiesShown: shown } : {}),
      ...(searchWork ? { searchWork } : {}),
    }));
    if (
      isSuccessfulCareerToolResult(result) &&
      this.options.mode === "progressive"
    ) {
      for (const c of CAREER_CAPABILITIES) {
        if (
          step.loadableIds.includes(c.id) &&
          step.activeIds.includes(c.id) &&
          c.tools.some(([tool]) => tool === name)
        )
          this.used.add(c.id);
      }
    }
    // Refresh actual state even for a revision conflict, before the next completion.
    try {
      await this.options.refreshAfterTool?.(name, result, input as Record<string, unknown>);
    } catch (error) {
      throwIfToolControlError(error);
      reportToolDiagnostic({ error, source: "context_refresh" });
      console.warn("[career-capabilities] context refresh failed", {
        diagnostic: formatToolError(error),
        tool: name,
      });
    }
  }
  completedRecord(): CareerCapabilityTurnRecord {
    return {
      version: 2,
      status: "completed",
      mode: this.options.mode,
      activated: this.options.mode === "full" ? [] : [...this.activated],
      used: this.options.mode === "full" ? [] : [...this.used],
      replyId: this.replyId,
      offered: this.resolveStep(false).activeIds,
      toolResults: [...this.toolResults],
      handbooks: this.handbooks.snapshot(),
      loadedHandbooks: [...this.handbooks.loaded],
      injectedHandbooks: [...this.handbooks.injected],
    };
  }
}
