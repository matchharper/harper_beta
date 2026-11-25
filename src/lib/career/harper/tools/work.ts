import { createHash } from "node:crypto";
import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  ALL_CHANNELS, HarperToolInputError, UUID, bool, integerRevision, legacy, list, modelText, objectItems, oneOf, owner, params,
  readRows, record, resolveGoalMatching, splitRevision, str, strings, table, text, withoutUndefined, int, type Row,
} from "./shared";
import { parseRecordName, uuidPrefixRange } from "@/lib/career/workspace/paths";

async function owned(context: HarperToolContext, name: string, id: string) {
  return (await readRows(table(context, name).select("id").eq("talent_id", owner(context).userId).eq("id", id).limit(1))).length > 0;
}

/** Schedule targets: goals or searches continue a matching; appointments and company follow-ups are reloaded at run time. */
export async function scheduleTargets(context: HarperToolContext, values: string[]) {
  if (!values.length) return undefined;
  const refs: { matchingId?: string; meetingScheduleIds?: string[]; companyFollowupIds?: string[] } = {};
  for (const value of values) {
    if (UUID.test(value) && await owned(context, "meeting_schedules", value)) {
      refs.meetingScheduleIds = [...(refs.meetingScheduleIds ?? []), value];
      continue;
    }
    if (UUID.test(value) && await owned(context, "company_talent_followups", value)) {
      refs.companyFollowupIds = [...(refs.companyFollowupIds ?? []), value];
      continue;
    }
    const matchingId = await resolveGoalMatching(context, value).catch(error => {
      if (!(error instanceof HarperToolInputError)) throw error;
      return undefined;
    });
    if (!matchingId) throw new HarperToolInputError(`targets: "${value}" is not a goal with a search, an appointment or a company follow-up of theirs. A run at a set time needs only when and instruction.`);
    refs.matchingId = matchingId;
  }
  return refs;
}

/** A schedule's title, as people see it in their scheduled work: the instruction's first sentence. */
export function scheduleTitle(instruction: string) {
  const first = instruction.split(/(?<=[.!?。])\s|\n/)[0]?.trim() || instruction.trim();
  return first.length > 80 ? `${first.slice(0, 79)}…` : first;
}

async function scheduleIdFromPath(context: HarperToolContext, path: string) {
  const { id: prefix } = parseRecordName(path.slice("schedules/".length));
  if (!prefix) throw new HarperToolInputError(`No schedule ${path}.`);
  if (UUID.test(prefix)) return prefix;
  const [low, high] = uuidPrefixRange(prefix);
  const rows = await readRows(table(context, "talent_agent_schedules").select("id")
    .eq("talent_id", owner(context).userId).gte("id", low).lte("id", high).limit(2));
  if (rows.length !== 1) throw new HarperToolInputError(rows.length ? `${path} matches more than one schedule; use its id.` : `No schedule ${path}.`);
  return String(rows[0].id);
}

export async function scheduleInput(input: Record<string, unknown>, context: HarperToolContext) {
  const ref = text(input.id);
  const instruction = text(input.instruction);
  const timing = withoutUndefined({
    instruction,
    next_run_at: input.when === null ? null : text(input.when),
    interval_days: input.every_days === null ? null : typeof input.every_days === "number" ? input.every_days : undefined,
  });
  const targets = await scheduleTargets(context, strings(input.targets));
  if (!ref) {
    if (!instruction) throw new HarperToolInputError("instruction is needed to create a schedule.");
    return { action: "create", title: scheduleTitle(instruction), ...timing, ...(targets ? { target_refs: targets } : {}) };
  }
  const split = splitRevision(ref);
  const revision = split.revision;
  // The schedules/ file Harper sees names the schedule too (its id's first characters).
  const id = split.id.startsWith("schedules/") ? await scheduleIdFromPath(context, split.id) : split.id;
  const status = text(input.status);
  const [current] = revision === undefined || status === "active" || targets
    ? await readRows(table(context, "talent_agent_schedules").select("id,revision,status,target_refs")
      .eq("talent_id", owner(context).userId).eq("id", id).limit(1))
    : [];
  if ((revision === undefined || status === "active" || targets) && !current) throw new HarperToolInputError(`No schedule ${id}.`);
  const action = status === "paused" ? "pause" : status === "cancelled" ? "cancel"
    : status === "active" && current?.status !== "active" ? "resume" : "update";
  return {
    action,
    schedule_id: id,
    expected_revision: integerRevision(revision) ?? Number(current.revision),
    ...timing,
    // Targets join what the schedule already carries (the default run's own refs among them).
    ...(targets ? { target_refs: { ...record(current?.target_refs), ...targets } } : {}),
  };
}

export async function delegateInput(input: Record<string, unknown>, context: HarperToolContext) {
  const task = text(input.task);
  if (!task) throw new HarperToolInputError("task is needed.");
  const instruction = [
    task,
    text(input.expected_result) ? `Expected result: ${text(input.expected_result)}` : "",
    text(input.constraints) ? `Constraints: ${text(input.constraints)}` : "",
  ].filter(Boolean).join("\n\n");
  const replaces = text(input.replaces);
  if (replaces) {
    const { id, revision } = splitRevision(replaces);
    const [work] = await readRows(table(context, "talent_external_operations").select("id,revision,status")
      .eq("user_id", owner(context).userId).eq("kind", "delegated_work").eq("id", id).limit(1));
    if (!work) throw new HarperToolInputError(`replaces: no delegated work ${id}.`);
    if (!["completed", "cancelled"].includes(String(work.status)))
      return { action: "update", work_id: id, expected_revision: integerRevision(revision) ?? Number(work.revision), instruction };
  }
  // Delegated work rests on the person's request in the conversation (manage_career_work needs its message);
  // a run with no message from them does the work itself.
  if (!context.userMessageId && !context.userMessageIds?.length)
    throw new HarperToolInputError("This run has no message from the person to hand work off from; do this work in this run.");
  // The work row needs an identity: the same task in the same reply (a retried reply) reuses its work.
  const reply = context.resumeRequestId ?? context.userMessageId ?? context.backgroundInvocation?.runId ?? context.toolCallId ?? "turn";
  const identity = `delegate:${reply}:${createHash("sha256").update(task).digest("hex").slice(0, 16)}`;
  return { action: "start", mode: "independent", identity, instruction };
}

const ACTION_TYPES: Record<string, string> = { send_message: "send_message", compose_reply: "compose_reply" };

/** One home item change → today's manage_action_items change. A missing revision is read, as an edit names its item. */
export async function actionItemChange(context: HarperToolContext, raw: unknown) {
  const change = record(raw);
  const op = text(change.op);
  const item = withoutUndefined({
    title: text(change.title),
    description: typeof change.description === "string" ? change.description : undefined,
    buttonText: text(change.button),
    action: text(change.click) || text(change.text)
      ? { type: ACTION_TYPES[text(change.click) ?? ""] ?? text(change.click), text: typeof change.text === "string" ? change.text : "" } : undefined,
    priority: typeof change.priority === "number" ? change.priority : undefined,
    urgency: text(change.urgency),
  });
  if (op === "create") {
    for (const field of ["title", "buttonText", "action"] as const)
      if (item[field] === undefined) throw new HarperToolInputError(`${field === "buttonText" ? "button" : field === "action" ? "click and text" : field} is needed to create an item.`);
    return { operation: "create", item };
  }
  if (op !== "update" && op !== "delete") throw new HarperToolInputError("op is needed: create, update or delete.");
  const ref = text(change.id);
  if (!ref) throw new HarperToolInputError(`id is needed to ${op} an item.`);
  const { id, revision } = splitRevision(ref);
  const partialAction = op === "update" && Boolean(text(change.click)) !== (typeof change.text === "string");
  const [current] = revision === undefined || partialAction
    ? await readRows(table(context, "career_action_items").select("id,revision,action").eq("user_id", owner(context).userId).eq("id", id).is("deleted_at", null).limit(1))
    : [];
  if ((revision === undefined || partialAction) && !current) throw new HarperToolInputError(`No home item ${id}.`);
  const expectedRevision = integerRevision(revision) ?? Number(current.revision);
  if (op === "delete") return { operation: "delete", id, expectedRevision };
  // Changing only the click type or only its text keeps the other half.
  const action = partialAction
    ? { ...record(current.action), ...withoutUndefined({ type: text(change.click), text: typeof change.text === "string" ? change.text : undefined }) }
    : item.action;
  return { operation: "update", id, expectedRevision, item: { ...item, ...(action ? { action } : {}) } };
}

export const WORK_TOOLS: HarperToolDefinition[] = [
  {
    name: "schedule",
    description: D.schedule,
    parameters: params({
      id: str(),
      when: str(),
      every_days: { type: ["number", "null"] },
      instruction: str(),
      status: oneOf(["active", "paused", "cancelled"]),
      targets: list("Goals, appointments or company follow-ups."),
    }),
    channels: ALL_CHANNELS,
    legacy: ["upsert_schedule"],
    execute: async (input, context) => legacy("upsert_schedule", await scheduleInput(input, context), context),
  },
  {
    name: "delegate",
    description: D.delegate,
    parameters: params({ task: str(), expected_result: str(), constraints: str(), replaces: str() }, ["task"]),
    channels: ALL_CHANNELS,
    legacy: ["manage_work"],
    execute: async (input, context) => legacy("manage_work", await delegateInput(input, context), context),
  },
  {
    name: "upsert_plan",
    description: D.upsert_plan,
    parameters: params({
      changes: list(undefined, objectItems({ id: str(), text: str(), status: oneOf(["pending", "in_progress", "done"]), delete: bool() })),
    }, ["changes"]),
    channels: ["web_chat"],
    legacy: ["upsert_plan"],
    execute: (input, context) => legacy("upsert_plan", { changes: Array.isArray(input.changes) ? input.changes : [] }, context),
  },
  {
    name: "manage_action_items",
    description: D.manage_action_items,
    parameters: params({
      changes: list(undefined, objectItems({
        op: oneOf(["create", "update", "delete"], "create needs title, button, click and text."),
        id: str(),
        title: str(), description: str(), button: str(),
        click: oneOf(["send_message", "compose_reply"]),
        text: str(),
        priority: int(),
        urgency: oneOf(["normal", "soon", "urgent"]),
      }, ["op"])),
    }, ["changes"]),
    channels: ALL_CHANNELS,
    legacy: ["manage_action_items"],
    async execute(input, context) {
      const raw = Array.isArray(input.changes) ? input.changes : [];
      if (!raw.length) throw new HarperToolInputError("changes is needed.");
      // A change naming a missing item is that change's failure; the rest go through.
      const changes: Row[] = [], failed: string[] = [];
      for (const [index, change] of raw.entries()) {
        try { changes.push(await actionItemChange(context, change)); }
        catch (error) { failed.push(`Change ${index + 1} not made: ${error instanceof Error ? error.message : String(error)}`); }
      }
      if (!changes.length) throw new HarperToolInputError(failed.join("\n"));
      const result = record(await legacy("manage_action_items", { operation: "batch", changes }, context));
      return failed.length ? { ...result, modelOutput: [modelText(result), ...failed].filter(Boolean).join("\n") } : result;
    },
  },
];
