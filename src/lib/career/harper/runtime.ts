/**
 * The one-Harper runtime (docs/harper-redesign/implementation-plan-ko.md B5).
 *
 * It keeps the provider-loop contract of CareerCapabilityRuntime (claims, checkpoints,
 * deferred work, cancellation, receipts), so the existing transports run it unchanged.
 * What differs: one fixed tool list and one fixed set of input blocks for the whole reply,
 * no capability or handbook loaders, no tool-selecting model, and the run's read ledger
 * and offloaded results travel with the checkpoint.
 */
import {
  CareerCapabilityRuntime,
  type CareerCapabilityStep,
  type CareerReplyCheckpoint,
} from "../capabilities/runtime";
import { setCareerCapabilityUsageStep } from "@/lib/llm/usageContext";
import type { HarperInput } from "./input";
import type { HarperBlock } from "./types";

export { isHarperRuntime } from "./runtimeSwitch";

type RuntimeOptions = ConstructorParameters<typeof CareerCapabilityRuntime>[0];

/** Facts about dependencies a resumed reply was waiting on. */
export function renderResumedWork(
  waitFor: NonNullable<CareerReplyCheckpoint["waitFor"]>,
  pending: boolean | undefined,
): string {
  return [
    pending
      ? "This reply resumed on new input while these recorded dependencies were still pending. Their earlier running receipts do not show that they finished:"
      : "This reply resumed after these recorded dependencies stopped blocking it. The earlier queued or running receipts in the transcript are from before; each outcome may be completed, partial, failed or cancelled:",
    ...waitFor.map(work => `- ${work.kind}: ${work.id}`),
  ].join("\n");
}

/**
 * Calls that record what a reply says rather than find something for it: publishing, files, the shared company
 * material its facts came from, and the reply's checklist, which only changes the display (2026-12-02: a reply with
 * upsert_company or upsert_plan beside its publish took one more model step to say the same thing).
 */
const RECORDING_TOOLS = new Set(["upsert_opportunities", "write", "edit", "upsert_company", "upsert_plan"]);
/** Records the reply's words don't claim to the person: their failure leaves the text true. */
const FILE_TOOLS = new Set(["write", "edit", "upsert_company"]);
/** An upsert_opportunities item publishes when it carries an explanation, a rank or visible true (tools/opportunities.ts). */
const publishesSomething = (input: Record<string, unknown>) => Array.isArray(input.items) && input.items.some(item =>
  Boolean(item) && typeof item === "object" && (typeof (item as Record<string, unknown>).explanation === "string"
    || typeof (item as Record<string, unknown>).rank === "number" || (item as Record<string, unknown>).visible === true));

/**
 * A message call that saves a form for the person or changes one. In a live reply the form shows at the reply's end
 * (forms/replyFormMarkers.ts) and a body is not sent (tools/message.ts), so the words beside it need nothing from its
 * receipt. 12/3-12/5: written before the call ran, 20 replies guessed the form's ID ([[form:pending]]) and the next
 * step wrote the same reply again.
 */
const savesForm = (call: { name: string; input: Record<string, unknown> }) => call.name === "message"
  && (call.input.to ?? "user") === "user"
  && ((Array.isArray(call.input.form_items) && call.input.form_items.length > 0) || typeof call.input.form === "string")
  && call.input.coaching_topic === undefined;

const SENT_TO_USER_BY_EMAIL = (name: string, input: Record<string, unknown>) =>
  // A run without the person present reaches them only by email (tools/message.ts).
  (name === "message" && (input.to ?? "user") === "user" && typeof input.body === "string" && input.body.trim() !== "") ||
  (name === "deliver_career_email" && ["deliver", "retry"].includes(String(input.action ?? "deliver"))) ||
  (name === "contact_user" && input.channel === "email");

export class HarperRuntime extends CareerCapabilityRuntime {
  readonly harper: HarperInput;

  constructor(options: RuntimeOptions & { harper: HarperInput }) {
    const { harper, ...rest } = options;
    super({
      ...rest,
      // Nothing is selected or loaded in a Harper run: the list and the input stay fixed.
      preloads: [],
      selection: undefined,
      handbooks: [],
      allowLoaders: false,
      eligibleTools: harper.tools,
      getEligibleTools: undefined,
      refreshAfterTool: rest.refreshAfterTool,
    });
    this.harper = harper;
  }

  override isInternalTool(_name: string) {
    return false;
  }

  override load() {
    return {
      ok: false,
      error: "not_available",
      modelOutput: "Loading tools or handbooks is not part of this runtime. Every tool is already in the list.",
    };
  }

  protected override observeScheduledSources() {
    // Skills arrive with the event; nothing is loaded from tool results.
  }

  protected override get canOverlapInitialCheckpoint() { return true; }

  protected override checkpointExtras(): Partial<CareerReplyCheckpoint> {
    return {
      harper: {
        contract: "harper_v1",
        readLedger: this.harper.workspace.ledger(),
        offloads: this.harper.offloads.snapshot(),
      },
    };
  }

  /**
   * Text written with calls that only record it, publishing what it recommends, saving a form for the person and
   * editing files, is the reply once every call succeeds (2026-11-30, forms 2026-12-05): the receipts hold nothing the
   * text still needs, and reading them took another model step of 15-20 seconds before the same reply. Only while the
   * person waits for this reply; a run without them goes on to reach them by email after publishing.
   */
  override closesReply(calls: readonly { name: string; input: Record<string, unknown> }[]) {
    const run = this.options.promptArgs();
    if (run.backgroundInvocation || run.scheduledWork) return false;
    // A form shows at the end of a live web chat reply only; elsewhere its receipt still matters to what comes next.
    const form = (call: { name: string; input: Record<string, unknown> }) => this.harper.liveChat && savesForm(call);
    return calls.length > 0 && calls.every(call => RECORDING_TOOLS.has(call.name) || form(call))
      && calls.some(call => (call.name === "upsert_opportunities" && publishesSomething(call.input)) || form(call));
  }

  /**
   * After a reply call was shown, a response that only records what it says ends the turn once its calls all succeed:
   * the next step would only write text no one sees (2026-12-02, 9 seconds after a publish and three records).
   */
  override recordsOnly(calls: readonly { name: string; input: Record<string, unknown> }[]) {
    return calls.length > 0 && calls.every(call => RECORDING_TOOLS.has(call.name));
  }

  /**
   * Only saving files failed, or only some of the publish's items: the text was already shown and what it says about
   * the published options is true, so it stays the reply and the rest of the reply only repairs what failed. Read
   * with its receipts, the text was written again as a second reply (2026-12-01, a GOAL.md write refused for want of
   * its revision; 2026-12-02, one company of five whose name matched several).
   */
  override keepsReply(callIds: readonly string[]) {
    const results = callIds.map(id => this.toolResults.find(result => result.callId === id));
    return results.every(result => result && (result.successful || FILE_TOOLS.has(result.name)
      || (result.name === "upsert_opportunities" && result.status === "partial")));
  }

  /** A scheduled run ends once its email to the person was sent (no second send). */
  override shouldFinishAfterTool(name: string, input: Record<string, unknown>, result: unknown) {
    if (!this.options.promptArgs().scheduledWork) return false;
    if (!result || typeof result !== "object" || !("status" in result) || result.status !== "sent") return false;
    return SENT_TO_USER_BY_EMAIL(name, input);
  }

  private blocks(): HarperBlock[] {
    const waitFor = this.options.resume?.waitFor;
    return [
      ...this.harper.blocks,
      ...(waitFor?.length
        ? [{ key: "resumed_work" as const, cacheable: false, text: renderResumedWork(waitFor, this.options.resumeDependenciesPending) }]
        : []),
    ];
  }

  override resolveStep(record = true): CareerCapabilityStep {
    const assembled = this.blocks();
    const systemBlocks = this.options.adaptPromptBlocks?.(assembled) ?? assembled;
    const tools = this.harper.tools;
    const names = tools.map(tool => tool.function.name);
    const nameSet = new Set(names);
    const step: CareerCapabilityStep = {
      tools,
      catalogText: "",
      eligibleNames: nameSet,
      offeredNames: nameSet,
      activeIds: [],
      eligibleIds: [],
      loadableIds: [],
      policyToolNames: names,
      systemBlocks,
      handbooks: [],
    };
    if (record) {
      const metrics = {
        step: this.stepCount++,
        version: 1,
        runtime: "harper",
        isOnboardingDone: true,
        mode: this.options.mode,
        capabilities: [],
        tools: names,
        skills: this.harper.skills,
        systemChars: systemBlocks.reduce((n, b) => n + b.text.length, 0),
        schemaChars: JSON.stringify(tools).length,
        domainCalls: this.domainCalls,
        loaderCalls: this.loaderCalls,
        handbooks: [],
      };
      setCareerCapabilityUsageStep(metrics);
      this.options.onStep?.(metrics);
    }
    return step;
  }
}
