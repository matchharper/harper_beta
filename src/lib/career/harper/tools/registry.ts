/**
 * The fixed Harper tool list (docs/harper-redesign/implementation-plan-ko.md B6).
 * Each tool wraps today's executors and only rewrites the model-facing schema and description.
 * The list is the same for every step of a reply; old names still run for old transcripts.
 */
import type { TalentChatTool } from "@/lib/talentOnboarding/llm";
import type { TalentToolExecutionContext } from "@/lib/talentOnboarding/tools";
import type { HarperChannel } from "@/lib/career/harper/types";
import type { OffloadStore, WorkspaceSession } from "@/lib/career/workspace";
import { WORKSPACE_TOOLS } from "@/lib/career/workspace/tools";
import { formatToolResultText } from "@/lib/llm/promptText";
import { aliasedOldNames } from "./aliases";
import { needsTheirDecision, newCommitment, personBehindTurn } from "./authority";
import { harperToolDeps, record } from "./shared";
import { WEB_TOOLS } from "./web";
import { BROWSER_TOOLS } from "./browser";
import { MESSAGE_TOOLS } from "./message";
import { OUTWARD_TOOLS } from "./outward";
import { WORK_TOOLS } from "./work";
import { OPPORTUNITY_TOOLS } from "./opportunities";
import { COMPANY_TOOLS } from "./companies";
import { PROFILE_TOOLS } from "./profile";

export type HarperToolContext = TalentToolExecutionContext & {
  workspace: WorkspaceSession;
  offloads: OffloadStore;
  harperChannel: HarperChannel;
  delegated: boolean;
};

export type HarperToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  channels: HarperChannel[];
  /** Existing tool names this tool replaces; analytics and old transcripts map through them. */
  legacy: string[];
  /** The schema a channel sees when the executor's contract differs there (voice has no forms, email no live cards). */
  view?(channel: HarperChannel): { description: string; parameters: Record<string, unknown> };
  execute(input: Record<string, unknown>, context: HarperToolContext): Promise<unknown>;
};

/** The fixed order. A tool absent from a channel is left out; the others keep their places. */
export const HARPER_TOOL_ORDER = [
  "read", "write", "edit", "search",
  "web_search", "open_url", "browser", "message", "contact_company", "send_as_user",
  "schedule", "delegate", "upsert_plan",
  "get_role_context", "search_opportunities", "upsert_opportunities",
  "read_companies", "upsert_company", "save_job_posting",
  "update_profile", "upsert_document", "update_settings", "follow_company", "manage_action_items",
] as const;

/** Old tool name → new tool name, for logs, cost attribution and old transcripts (plan B6). */
export { TOOL_NAME_ALIASES, harperToolName, isHarperTool } from "./aliases";

/** The old tools a new one replaces: its definition's `legacy` list (its own name included when it kept it). */
export function harperToolLegacyNames(name: string): string[] {
  return harperToolDefinition(name)?.legacy ?? aliasedOldNames(name);
}

const FIXED_TOOLS: HarperToolDefinition[] = [
  ...WEB_TOOLS, ...BROWSER_TOOLS, ...MESSAGE_TOOLS, ...OUTWARD_TOOLS, ...WORK_TOOLS,
  ...OPPORTUNITY_TOOLS, ...COMPANY_TOOLS, ...PROFILE_TOOLS,
];

/** Workspace tools are read when used, so their module can import from this one. */
function orderedTools(): HarperToolDefinition[] {
  const byName = new Map<string, HarperToolDefinition>();
  for (const tool of [...WORKSPACE_TOOLS, ...FIXED_TOOLS]) if (!byName.has(tool.name)) byName.set(tool.name, tool);
  const known: readonly string[] = HARPER_TOOL_ORDER;
  const extra = WORKSPACE_TOOLS.filter(tool => !known.includes(tool.name));
  return [
    ...known.slice(0, 4).flatMap(name => byName.get(name) ?? []),
    ...extra,
    ...known.slice(4).flatMap(name => byName.get(name) ?? []),
  ];
}

export function harperToolDefinition(name: string) {
  return orderedTools().find(tool => tool.name === name);
}

/** Lets the model say in the work log what a call is doing; the chat turn strips it before execution. */
const STATUS_PARAMETER = "_uiStatusMessage";
function withStatus(name: string, parameters: Record<string, unknown>) {
  if (name === "upsert_plan") return parameters;
  return { ...parameters, properties: { ...record(parameters.properties), [STATUS_PARAMETER]: { type: "string" } } };
}

/**
 * The reply checklist rides on other calls. As a tool of its own the model called it alone, a whole
 * model turn that only changed the display (2-4 per recommendation reply in the 2026-11-25
 * evaluation). Where the checklist is offered (`upsert_plan` survives the channel and request
 * filters), every other tool takes `_plan` and the checklist tool itself is not sent.
 */
const PLAN_PARAMETER = "_plan";
// Its fields are explained once, in the channel block (PLAN_RULES), not in every tool.
const PLAN_SCHEMA = { type: "array", items: { type: "object" } };

export const PLAN_RULES = `### Checklist
Every tool call can carry \`_plan\`: changes to a checklist of this reply's steps that the person sees while you work. Start one only when the reply will take a while or has three or more steps. A change without id adds an item (text; status pending unless given); with id it changes that item's text or status (pending, in_progress, done), or removes it with delete: true. The checklist has no call of its own: put each change on the call that starts or finishes that step, and mark the last step done on the reply's last call. That call's result shows the checklist with ids. It lasts for this reply and then stays visible with each item's last status.`;

export function offersHarperPlan(tools: readonly TalentChatTool[]) {
  return tools.some(tool => PLAN_PARAMETER in record(tool.function.parameters?.properties));
}
export function foldHarperPlan(tools: readonly TalentChatTool[]): TalentChatTool[] {
  if (!tools.some(tool => tool.function.name === "upsert_plan")) return [...tools];
  return tools.filter(tool => tool.function.name !== "upsert_plan").map(tool => ({
    ...tool,
    function: {
      ...tool.function,
      parameters: {
        ...tool.function.parameters,
        properties: { ...record(tool.function.parameters?.properties), [PLAN_PARAMETER]: PLAN_SCHEMA },
      },
    },
  }));
}

export function resolveHarperTools(args: { channel: HarperChannel; delegated: boolean }): { tools: TalentChatTool[]; names: string[] } {
  // A delegated run keeps the same list; message refuses there, so the list and its cache never change mid-run.
  const tools = orderedTools().flatMap((tool): TalentChatTool[] => {
    if (!tool.channels.includes(args.channel)) return [];
    const view = tool.view?.(args.channel) ?? { description: tool.description, parameters: tool.parameters };
    return [{ type: "function", function: { name: tool.name, description: view.description, parameters: withStatus(tool.name, view.parameters) } }];
  });
  return { tools, names: tools.map(tool => tool.function.name) };
}

const DELEGATED_MESSAGE =
  "Nothing was sent: a delegated run reports to the conversation that delegated it and doesn't contact the person or Harper's team. Its final text is that report.";

/**
 * A large result's model text is saved for this run and previewed (README "읽기와 맥락 계약" 6). `read` is never
 * offloaded, and neither is a search: its page of options (30 at most, the rest in the search's candidates.md) is
 * what the choice is made from. Offloaded, a search showed two of its options and the rest took a step of
 * reading each time (three steps in one recommendation reply, 2026-11-25).
 */
const NEVER_OFFLOADED = new Set(["read", "search_opportunities"]);
function offload(name: string, result: unknown, context: HarperToolContext) {
  if (NEVER_OFFLOADED.has(name) || !context.offloads) return result;
  const text = formatToolResultText(result);
  const shown = context.offloads.maybeOffload({ tool: name, callId: String(context.toolCallId ?? `${name}-${Date.now()}`), text });
  if (shown === text) return result;
  return { ...(result && typeof result === "object" && !Array.isArray(result) ? result : {}), modelOutput: shown };
}

/**
 * What the nightly memory review may do (redesign README 6.6): read, change Harper's own files, and set a
 * one-time run for work that nothing is watching, such as a reply Harper promised by a date (harness 4.6).
 * That run is an ordinary Harper run with its own boundaries; the review itself still reaches no one. A
 * recurring run or a change to a saved schedule waits for the person, who isn't here (consent).
 */
const MEMORY_REVIEW_TOOLS = new Set(["read", "search", "write", "edit", "read_companies", "get_role_context"]);
const MEMORY_REVIEW_REFUSAL =
  "Not done: the memory review reads and updates Harper's files and can set a one-time run; it doesn't contact anyone, act outside or start searches.";
/** Why the memory review may not make this call, or null when it may. */
function memoryReviewRefusal(name: string, args: Record<string, unknown>): string | null {
  if (MEMORY_REVIEW_TOOLS.has(name)) return null;
  if (name !== "schedule") return MEMORY_REVIEW_REFUSAL;
  if (args.id || (args.status && args.status !== "active"))
    return "Not done: a saved schedule changes only with the person, who isn't here in the memory review. Write in HARPER.md what to change with them.";
  if (args.every_days !== undefined && args.every_days !== null)
    return "Not done: a recurring run needs the person's agreement, which the memory review can't get. A one-time run (no every_days) can be set now.";
  return null;
}

export async function executeHarperTool(name: string, input: Record<string, unknown>, context: HarperToolContext): Promise<unknown> {
  const { [STATUS_PARAMETER]: _status, [PLAN_PARAMETER]: planChanges, ...args } = input ?? {};
  if (Array.isArray(planChanges) && planChanges.length) {
    const plan = await harperToolDeps.runLegacy("upsert_plan", { changes: planChanges }, context).catch((error: Error) => ({ modelOutput: `The checklist was not changed: ${error.message}` }));
    const result = await executeHarperTool(name, args, context);
    const text = [formatToolResultText(result), formatToolResultText(plan)].filter(Boolean).join("\n\n");
    return { ...(result && typeof result === "object" && !Array.isArray(result) ? result : {}), modelOutput: text };
  }
  // The list stays fixed for the run's cache; the boundary is kept here, at execution.
  const reviewRefusal = context.backgroundInvocation?.trigger === "career_memory_review" ? memoryReviewRefusal(name, args) : null;
  if (reviewRefusal) return { ok: false, status: "refused", modelOutput: reviewRefusal };
  // Something new in their name runs only with a message of theirs behind the turn; otherwise it is prepared and
  // brought to them (authority.ts). The tool stays in the list either way, so Harper still knows it can offer it.
  const commitment = await newCommitment(name, args, context);
  if (commitment && !(await personBehindTurn(context)))
    return { ok: false, status: "needs_their_decision", modelOutput: needsTheirDecision(commitment) };
  const tool = harperToolDefinition(name);
  // Old transcripts and names outside the fixed list keep today's executor.
  if (!tool) return offload(name, await harperToolDeps.runLegacy(name, args, context), context);
  if (context.delegated && name === "message") return { ok: false, status: "not_sent", modelOutput: DELEGATED_MESSAGE };
  return offload(name, await tool.execute(args, context), context);
}
