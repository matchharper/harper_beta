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

  protected override checkpointExtras(): Partial<CareerReplyCheckpoint> {
    return {
      harper: {
        contract: "harper_v1",
        readLedger: this.harper.workspace.ledger(),
        offloads: this.harper.offloads.snapshot(),
        workspace: this.harper.blocks.find(block => block.key === "workspace")?.text,
      },
    };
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
