import { createHash } from "node:crypto";
import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import {
  ALL_CHANNELS, HarperToolInputError, UUID, bool, integerRevision, legacy, list, objectItems, oneOf, owner, params,
  printedRef, readRows, record, resolveGoalMatching, splitRevision, str, strings, table, text, withoutUndefined, type Row,
} from "./shared";
import { parseRecordName, uuidPrefixRange } from "@/lib/career/workspace/paths";

async function owned(context: HarperToolContext, name: string, id: string) {
  return (await readRows(table(context, name).select("id").eq("talent_id", owner(context).userId).eq("id", id).limit(1))).length > 0;
}

/** The person's most recent search that holds this role or company (a recommendation stands for its role). */
async function searchHolding(context: HarperToolContext, ref: { kind: string; id: string }) {
  const userId = owner(context).userId;
  let roleId = ref.kind === "role" ? ref.id : undefined;
  if (ref.kind === "recommendation" || ref.kind === "opportunity") {
    const [rec] = await readRows(table(context, "talent_opportunity_recommendation").select("role_id")
      .eq("talent_id", userId).eq("id", ref.id).limit(1));
    roleId = rec?.role_id ? String(rec.role_id) : undefined;
  }
  const column = roleId ? "role_id" : ref.kind === "company" || ref.kind === "company_workspace" ? "company_workspace_id" : undefined;
  if (!column) return undefined;
  const [row] = await readRows(table(context, "talent_matching_candidates").select("matching_id")
    .eq("talent_id", userId).eq(column, roleId ?? ref.id).order("updated_at", { ascending: false }).limit(1));
  return row?.matching_id ? String(row.matching_id) : undefined;
}

/** Schedule targets: goals or searches continue a matching; appointments and company follow-ups are reloaded at run time. */
export async function scheduleTargets(context: HarperToolContext, values: string[]) {
  if (!values.length) return undefined;
  const refs: { matchingId?: string; meetingScheduleIds?: string[]; companyFollowupIds?: string[] } = {};
  for (const written of values) {
    const printed = printedRef(written);
    // A role or company printed in search candidates or stalled steps continues the search that holds it.
    const value = printed ? await searchHolding(context, printed) ?? written : written;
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
    if (!matchingId) throw new HarperToolInputError(printed
      ? `targets: ${printed.kind} ${printed.id} is in none of their searches. Name it in instruction; a run at a set time needs only when and instruction.`
      : `targets: "${value}" is not a goal with a search, an appointment or a company follow-up of theirs. A run at a set time needs only when and instruction.`);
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
  // One level only (OpenClaw leaf, Claude Code fork). A delegated run carries the person's message as its source,
  // so the message check below would pass and each level could start or restart runs the conversation never asked for.
  if (context.delegated)
    throw new HarperToolInputError("This run is itself delegated work: do this part here and put what remains in your report.");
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
  return { action: "start", mode: "independent", identity, instruction, ...(input.quick === true ? { pace: "quick" } : {}) };
}

/**
 * The work's name as the person sees it beside the chat (its tab and progress card). The database function keeps a
 * fixed set of request keys, so the name is added right after the work is started or changed, only over the revision
 * just written: a later change by its run is never overwritten. A name that could not be saved leaves the work as it is.
 */
async function nameWork(context: HarperToolContext, result: Row, title: string | undefined) {
  const work = record(result.work);
  if (typeof work.id !== "string" || typeof work.revision !== "number") return;
  const request = record(work.request);
  // The skills this reply had for the work go with it, so the run starts from the same method (harness 3.5).
  const skills = [...new Set([...strings(request.skills), ...(context.workSkills ?? [])])];
  const named = title && request.title !== title;
  if (!named && skills.length === strings(request.skills).length) return;
  const { error } = await table(context, "talent_external_operations").update({
    request: { ...request, ...(title ? { title } : {}), ...(skills.length ? { skills } : {}) },
  })
    .eq("user_id", owner(context).userId).eq("kind", "delegated_work").eq("id", work.id).eq("revision", work.revision);
  if (error) console.warn("[career-work] Work name not saved", { workId: work.id, error: error.message });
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
    parameters: params({ task: str(), title: str(), expected_result: str(), constraints: str(), quick: bool(), replaces: str() }, ["task"]),
    channels: ALL_CHANNELS,
    legacy: ["manage_work"],
    execute: async (input, context) => {
      const result = await legacy("manage_work", await delegateInput(input, context), context);
      await nameWork(context, result, text(input.title)).catch(error => console.warn("[career-work] Work name not saved", String(error)));
      return result;
    },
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
];
