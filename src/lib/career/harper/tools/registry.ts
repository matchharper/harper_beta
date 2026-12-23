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
import { harperToolDeps, owner, readRows, record, table } from "./shared";
import { WEB_TOOLS } from "./web";
import { BROWSER_TOOLS } from "./browser";
import { MESSAGE_TOOLS } from "./message";
import { OUTWARD_TOOLS } from "./outward";
import { WORK_TOOLS, scheduleInput } from "./work";
import { PERIODIC_RUN_KEY } from "@/lib/career/schedules/server";
import { OPPORTUNITY_TOOLS } from "./opportunities";
import { COMPANY_TOOLS } from "./companies";
import { PROFILE_TOOLS } from "./profile";
import { CONNECTION_TOOLS } from "./connections";
import type { Wake } from "@/lib/connections/requests";

export type HarperToolContext = TalentToolExecutionContext & {
  workspace: WorkspaceSession;
  offloads: OffloadStore;
  harperChannel: HarperChannel;
  delegated: boolean;
  /** A quick delegated run (delegate quick): reads, and saves company research, nothing else. */
  delegatedQuick?: boolean;
  /** The skills this reply started with for its work; a run it delegates to starts with them too. */
  workSkills?: readonly string[];
  /**
   * A room's conversation (roomTurn.ts): the member whose message this run answers is `userId`, and that message
   * stands behind the turn as a person's chat message does (authority.ts). Room messages are not talent_messages,
   * so there is no `userMessageId` to say it.
   */
  memberPresent?: boolean;
  /**
   * The run of someone who is not a member (guestTurn.ts): `userId` is their guest id, and their words are in the
   * mail thread with them, not in a conversation or a room.
   */
  guestThread?: boolean;
  /**
   * A room's conversation: runs this turn leads to that must start after its reply is posted (a request that got its
   * yes). In a person's own conversation a run waits for the turn by itself, since both claim the conversation.
   */
  afterReply?: Wake[];
};

export type HarperToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  channels: HarperChannel[];
  /** Existing tool names this tool replaces; analytics and old transcripts map through them. */
  legacy: string[];
  /** Offered only to a person who has connections on (src/lib/connections); absent from everyone else's list. */
  connections?: boolean;
  /**
   * The schema a channel sees when the executor's contract differs there (voice has no forms, email no live cards), or
   * when the person has connections on and the tool can do more for them.
   */
  view?(channel: HarperChannel, connections: boolean): { description: string; parameters: Record<string, unknown> };
  execute(input: Record<string, unknown>, context: HarperToolContext): Promise<unknown>;
};

/** The fixed order. A tool absent from a channel is left out; the others keep their places. */
export const HARPER_TOOL_ORDER = [
  "read", "write", "edit", "search",
  "web_search", "open_url", "browser", "message", "contact_company", "send_as_user",
  "schedule", "delegate", "upsert_plan",
  "get_role_context", "search_opportunities", "upsert_opportunities",
  "read_companies", "upsert_company", "save_job_posting",
  "update_profile", "upsert_document", "update_settings", "follow_company",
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
    // After the fixed list, so the list of a person without connections is unchanged.
    ...CONNECTION_TOOLS,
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

export function resolveHarperTools(args: { channel: HarperChannel; delegated: boolean; connections?: boolean }): { tools: TalentChatTool[]; names: string[] } {
  // A delegated run keeps the same list; message refuses there, so the list and its cache never change mid-run.
  const tools = orderedTools().flatMap((tool): TalentChatTool[] => {
    if (!tool.channels.includes(args.channel)) return [];
    if (tool.connections && !args.connections) return [];
    const view = tool.view?.(args.channel, Boolean(args.connections)) ?? { description: tool.description, parameters: tool.parameters };
    return [{ type: "function", function: { name: tool.name, description: view.description, parameters: withStatus(tool.name, view.parameters) } }];
  });
  return { tools, names: tools.map(tool => tool.function.name) };
}

const DELEGATED_MESSAGE =
  "Nothing was sent: a delegated run reports to the conversation that delegated it and doesn't contact the person or Harper's team. Its final text is that report. A form for the person (form_items alone) can be saved here; the conversation shows it with its next reply.";

/** A large result's model text is saved for this run and previewed (README "읽기와 맥락 계약" 6); the store decides which tools never are. */
function offload(name: string, result: unknown, context: HarperToolContext) {
  if (!context.offloads) return result;
  const text = formatToolResultText(result);
  const shown = context.offloads.maybeOffload({ tool: name, callId: String(context.toolCallId ?? `${name}-${Date.now()}`), text });
  if (shown === text) return result;
  return { ...(result && typeof result === "object" && !Array.isArray(result) ? result : {}), modelOutput: shown };
}

/**
 * What the nightly memory review may do (redesign README 6.6): read, change Harper's own files, and set a
 * one-time run for work that nothing is watching, such as a reply Harper promised by a date (harness 4.6).
 * That run is an ordinary Harper run with its own boundaries; the review itself still reaches no one. A
 * recurring run or a change to a saved schedule waits for the person, who isn't here (consent). How often
 * Harper's default run comes is Harper's own call while they are away (proactive-contact), so the review of
 * a day they came back may set it again (schedule, its id and every_days alone). The cadence they set themselves
 * stays readable in the schedule's change history (readOwnCadence).
 */
const MEMORY_REVIEW_TOOLS = new Set(["read", "search", "write", "edit", "read_companies", "get_role_context"]);
const MEMORY_REVIEW_REFUSAL =
  "Not done: the memory review reads and updates Harper's files, can set a one-time run and how often Harper's default run comes; it doesn't contact anyone, act outside or start searches.";
const SAVED_SCHEDULE_REFUSAL =
  "Not done: a saved schedule changes only with the person, who isn't here in the memory review. Write in TO_BRING_UP.md what to change with them. How often Harper's default run comes can be set: schedule with its id and every_days alone.";
/** Why the memory review may not make this call, or null when it may. */
async function memoryReviewRefusal(name: string, args: Record<string, unknown>, context: HarperToolContext): Promise<string | null> {
  // Looking up a company's people is a paid search done for a person who wants to reach that company.
  if (name === "read_companies" && args.find_contacts === true) return MEMORY_REVIEW_REFUSAL;
  if (MEMORY_REVIEW_TOOLS.has(name)) return null;
  if (name !== "schedule") return MEMORY_REVIEW_REFUSAL;
  if (args.id) {
    const cadenceOnly = typeof args.every_days === "number" && Object.keys(args).every(key => key === "id" || key === "every_days");
    if (!cadenceOnly) return SAVED_SCHEDULE_REFUSAL;
    const { schedule_id: id } = await scheduleInput(args, context) as { schedule_id?: string };
    const [row] = id ? await readRows(table(context, "talent_agent_schedules").select("schedule_key")
      .eq("talent_id", owner(context).userId).eq("id", id).limit(1)) : [];
    return row?.schedule_key === PERIODIC_RUN_KEY ? null : SAVED_SCHEDULE_REFUSAL;
  }
  if (args.status && args.status !== "active") return SAVED_SCHEDULE_REFUSAL;
  if (args.every_days !== undefined && args.every_days !== null)
    return "Not done: a recurring run needs the person's agreement, which the memory review can't get. A one-time run (no every_days) can be set now.";
  return null;
}

/** What a quick delegated run may do: it runs on a cheaper model, so it reads and reports. */
const QUICK_RUN_TOOLS = new Set(["read", "search", "web_search", "open_url", "get_role_context", "read_companies", "upsert_company"]);
const QUICK_RUN_REFUSAL =
  "Not done: a quick run only reads and saves company research. Put what should be done next in your report.";

export async function executeHarperTool(name: string, input: Record<string, unknown>, context: HarperToolContext): Promise<unknown> {
  const { [STATUS_PARAMETER]: _status, ...args } = input ?? {};
  if (context.delegatedQuick && !QUICK_RUN_TOOLS.has(name)) return { ok: false, status: "refused", modelOutput: QUICK_RUN_REFUSAL };
  // The list stays fixed for the run's cache; the boundary is kept here, at execution.
  const reviewRefusal = context.backgroundInvocation?.trigger === "career_memory_review" ? await memoryReviewRefusal(name, args, context) : null;
  if (reviewRefusal) return { ok: false, status: "refused", modelOutput: reviewRefusal };
  // Something new in their name runs only with a message of theirs behind the turn; otherwise it is prepared and
  // brought to them (authority.ts). The tool stays in the list either way, so Harper still knows it can offer it.
  const commitment = await newCommitment(name, args, context);
  if (commitment && !(await personBehindTurn(context)))
    return { ok: false, status: "needs_their_decision", modelOutput: needsTheirDecision(commitment) };
  const tool = harperToolDefinition(name);
  // Old transcripts and names outside the fixed list keep today's executor.
  if (!tool) return offload(name, await harperToolDeps.runLegacy(name, args, context), context);
  // A delegated run saves a form for the person (an application's confirmation, tied to its work); the conversation's
  // next reply shows it. Anything that reaches someone directly stays with that conversation.
  if (context.delegated && name === "message") {
    const formOnly = Array.isArray(args.form_items) && args.form_items.length > 0 && !args.body && !args.coaching_topic
      && (args.to === undefined || args.to === "user");
    if (!formOnly) return { ok: false, status: "not_sent", modelOutput: DELEGATED_MESSAGE };
  }
  return offload(name, await tool.execute(args, context), context);
}
