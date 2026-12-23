import { listCoverage } from "@/lib/career/listCoverage";
import { CronExpressionParser, CronDate } from "cron-parser";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { formatLlmDateTime, PROMPT_TIME_ZONE } from "@/lib/llm/promptDateTime";
import { formatScheduleTargets } from "./targetText";
import { formatTalentMessageContentForLlmPrompt } from "../opportunityFeedbackNote";

/** Harper's default periodic run (migration 20261125100000). The account
 * reservation, schedule_key career_check_in, carries this title; rows still holding
 * Harper's default text carry this instruction. */
export const HARPER_PERIODIC_RUN_TITLE = "Harper periodic run";
export const HARPER_PERIODIC_RUN_INSTRUCTION =
  "Harper's default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up.";

export type CareerSchedule = {
  id: string;
  talent_id: string;
  conversation_id: string | null;
  title: string;
  instruction: string;
  target_refs: Record<string, unknown>;
  timezone: string;
  next_run_at: string | null;
  recurrence: string | null;
  schedule_key?: string | null;
  interval_days?: number | null;
  last_change?: {
    id: string;
    request: Record<string, unknown>;
    created_at: string;
    source_message_text?: string;
    /** When the person sent that message, for the screen. */
    source_message_created_at?: string;
  } | null;
  status: string;
  revision: number;
  directive_revision: number;
  last_run_id: string | null;
  last_run?: { id: string; status: string; completed_at: string | null } | null;
};
const database = (admin: TalentAdminClient) => admin as any;
const scheduleFields =
  "*,last_run:opportunity_discovery_run!talent_agent_schedules_last_run_id_fkey(id,status,completed_at),last_change:talent_external_operations!talent_agent_schedules_last_operation_id_fkey(id,request,created_at)";

export function nextScheduleOccurrence(
  recurrence: string | null,
  timezone: string,
  after: Date,
  intervalDays?: number | null
): string | null {
  if (intervalDays != null) {
    if (recurrence || !Number.isFinite(intervalDays) || intervalDays <= 0)
      throw new Error(
        "Use a positive interval_days or a cron recurrence, not both."
      );
    return new Date(after.getTime() + intervalDays * 86400000).toISOString();
  }
  if (!recurrence) return null;
  return CronExpressionParser.parse(recurrence, {
    tz: timezone,
    currentDate: after,
  })
    .next()
    .toDate()
    .toISOString();
}

export async function listCareerSchedules(args: {
  admin: TalentAdminClient;
  userId: string;
  status?: string;
  offset?: number;
  limit?: number;
}) {
  const offset = args.offset ?? 0;
  const limit = args.limit ?? 30;
  let query = database(args.admin)
    .from("talent_agent_schedules")
    .select(scheduleFields, { count: "exact" })
    .eq("talent_id", args.userId);
  if (args.status) query = query.eq("status", args.status);
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id")
    .range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);
  return {
    schedules: (data ?? []) as CareerSchedule[],
    total: count as number | null,
    nextOffset: offset + limit < (count ?? 0) ? offset + limit : null,
  };
}

export async function readCareerSchedule(args: {
  admin: TalentAdminClient;
  userId: string;
  scheduleId: string;
}) {
  const { data, error } = await database(args.admin)
    .from("talent_agent_schedules")
    .select(scheduleFields)
    .eq("id", args.scheduleId)
    .eq("talent_id", args.userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Schedule unavailable.");
  const schedule = data as CareerSchedule;
  const messageId = schedule.last_change?.request.source_message_id;
  if (messageId) {
    const source = await database(args.admin)
      .from("talent_messages")
      .select("id,role,content,created_at,message_type,payload")
      .eq("id", messageId)
      .eq("user_id", args.userId)
      .eq("role", "user")
      .maybeSingle();
    if (source.error) throw new Error(source.error.message);
    if (source.data && schedule.last_change) {
      schedule.last_change.source_message_text =
        formatTalentMessageContentForLlmPrompt(source.data, {
          includeCreatedAt: false,
        });
      if (source.data.created_at)
        schedule.last_change.source_message_created_at = String(source.data.created_at);
    }
  }
  return schedule;
}

export type CareerScheduleOrigin = { originalText: string | null; sourceMessageId: number | null; changedBy: string | null };

/**
 * For each schedule a run continues: the person's message it was set up from, and who changed it last. A run may
 * rewrite its own schedule's instruction for later runs (the schedule tool), and the instruction is replaced whole, so
 * the run reads the person's own words beside it. source_message_id is kept from creation; later changes leave it.
 */
export async function readCareerScheduleOrigins(args: {
  admin: TalentAdminClient;
  userId: string;
  scheduleIds: string[];
}): Promise<Record<string, CareerScheduleOrigin>> {
  if (!args.scheduleIds.length) return {};
  const { data, error } = await database(args.admin)
    .from("talent_agent_schedules")
    .select("id,source_message_id,last_change:talent_external_operations!talent_agent_schedules_last_operation_id_fkey(request)")
    .eq("talent_id", args.userId)
    .in("id", args.scheduleIds);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{ id: string; source_message_id: number | string | null; last_change: { request?: { actor?: unknown } } | null }>;
  const messageIds = [...new Set(rows.map(row => Number(row.source_message_id)).filter(id => id > 0))];
  const messages = messageIds.length
    ? await database(args.admin)
      .from("talent_messages")
      .select("id,role,content,created_at,message_type,payload")
      .eq("user_id", args.userId)
      .eq("role", "user")
      .in("id", messageIds)
    : { data: [], error: null };
  if (messages.error) throw new Error(messages.error.message);
  // Dated, so a relative time in their words ("next Tuesday") still reads right in a later run.
  const texts = new Map(((messages.data ?? []) as Array<Record<string, unknown>>).map(message =>
    [Number(message.id), formatTalentMessageContentForLlmPrompt(message as never, { includeCreatedAt: true })]));
  return Object.fromEntries(rows.map(row => {
    const sourceMessageId = Number(row.source_message_id) > 0 ? Number(row.source_message_id) : null;
    const actor = row.last_change?.request?.actor;
    return [String(row.id), {
      originalText: (sourceMessageId && texts.get(sourceMessageId)) || null,
      sourceMessageId,
      changedBy: typeof actor === "string" ? actor : null,
    }];
  }));
}

export async function writeCareerSchedule(args: {
  admin: TalentAdminClient;
  userId: string;
  conversationId?: string | null;
  requestId: string;
  backgroundRunId?: string;
  sourceMessageId?: number;
  actor?: "user" | "career_agent";
  input: Record<string, unknown>;
}) {
  // Provenance is server-owned, never accepted from a tool or browser payload.
  const {
    background_run_id: _run,
    source_message_id: _message,
    actor: _actor,
    ...input
  } = args.input;
  const action = input.action ?? (input.schedule_id ? "update" : "create");
  const previous =
    action === "create"
      ? null
      : await readCareerSchedule({
          ...args,
          scheduleId: String(input.schedule_id ?? ""),
        });
  input.action = action;
  let targets = input.target_refs as Record<string, unknown> | undefined;
  if (targets?.matchingId !== undefined) {
    const { readOwnedMatchingId } = await import("../matching/focus");
    const matchingId = await readOwnedMatchingId(args, targets.matchingId);
    if (!matchingId) throw new Error("Matching unavailable.");
    targets = { ...targets, matchingId };
    input.target_refs = targets;
  }
  if (targets?.discovery !== undefined) {
    const {validateDiscovery}=await import("../resources/discovery");
    input.target_refs={...targets,discovery:await validateDiscovery(args,targets.discovery)};
  }
  const meetingIds = (
    input.target_refs as { meetingScheduleIds?: unknown } | undefined
  )?.meetingScheduleIds;
  if (meetingIds !== undefined) {
    if (!Array.isArray(meetingIds) || meetingIds.some(id => typeof id !== "string"))
      throw new Error("meetingScheduleIds must be appointment IDs.");
    if (meetingIds.length) {
      const { data, error } = await args.admin.from("meeting_schedules")
        .select("id").eq("talent_id", args.userId).in("id", meetingIds);
      if (error) throw new Error(error.message);
      if (new Set(data?.map(row => row.id)).size !== new Set(meetingIds).size)
        throw new Error("Appointment unavailable.");
    }
  }
  if (
    action === "create" &&
    (typeof input.title !== "string" || typeof input.instruction !== "string")
  )
    throw new Error("title and instruction are required.");
  const timezone = String(
    input.timezone ?? previous?.timezone ?? PROMPT_TIME_ZONE
  );
  new Intl.DateTimeFormat("en", { timeZone: timezone });
  if (action === "create" || input.timezone !== undefined)
    input.timezone = timezone;
  // Choosing either repetition replaces the other. Explicit null makes it one-time.
  if (input.interval_days != null && input.recurrence == null)
    input.recurrence = null;
  if (input.recurrence != null && input.interval_days == null)
    input.interval_days = null;
  const recurrence =
    input.recurrence === null
      ? null
      : String(input.recurrence ?? previous?.recurrence ?? "") || null;
  const intervalDays =
    input.interval_days === null
      ? null
      : input.interval_days === undefined
        ? (previous?.interval_days ?? null)
        : Number(input.interval_days);
  const now = new Date();
  const next = nextScheduleOccurrence(recurrence, timezone, now, intervalDays);
  const changesTiming =
    recurrence !== (previous?.recurrence ?? null) ||
    intervalDays !== (previous?.interval_days ?? null) ||
    timezone !== previous?.timezone;
  if (input.recurrence !== undefined) input.recurrence = recurrence;
  if (input.interval_days !== undefined) input.interval_days = intervalDays;
  if (action === "create") {
    input.recurrence = recurrence;
    input.interval_days = intervalDays;
  }
  if (input.next_run_at !== undefined && input.next_run_at !== null) {
    const date = new CronDate(String(input.next_run_at), timezone).toDate();
    if (!Number.isFinite(date.getTime()))
      throw new Error("next_run_at must be a valid instant with timezone.");
    // A time already past is due at once, so the schedule runs again right away (#197: the year written one short).
    if (date < now)
      throw new Error(
        `next_run_at ${date.toISOString()} is before now (${now.toISOString()}). Give the next run as a future time, year included.`
      );
    input.next_run_at = date.toISOString();
  }
  if (
    action === "create" ||
    action === "resume" ||
    (action === "update" && changesTiming && previous?.status === "active")
  ) {
    if (input.next_run_at === undefined)
      input.next_run_at =
        next ??
        (previous?.next_run_at && new Date(previous.next_run_at) > now
          ? previous.next_run_at
          : null);
    if (!input.next_run_at)
      throw new Error(
        "A next execution time is required for a one-time schedule."
      );
  }
  if (
    action === "update" &&
    previous?.status === "active" &&
    input.next_run_at === null
  )
    throw new Error(
      "An active schedule requires a next execution time. Use pause to stop future checks."
    );
  const { data, error } = await database(args.admin).rpc(
    "write_career_schedule",
    {
      p_user_id: args.userId,
      p_conversation_id: args.conversationId ?? null,
      p_request_id: args.requestId,
      p_input: {
        ...input,
        actor: args.actor ?? "user",
        ...(args.backgroundRunId
          ? { background_run_id: args.backgroundRunId }
          : {}),
        ...(args.sourceMessageId
          ? { source_message_id: args.sourceMessageId }
          : {}),
      },
    }
  );
  if (error) throw new Error(error.message);
  return data as CareerSchedule;
}

export async function readCareerCheckIn(args: {
  admin: TalentAdminClient;
  userId: string;
}) {
  // Repairs only a missing initial account reservation. Pauses and
  // custom rules are returned unchanged by this idempotent insert-only RPC.
  const { data, error } = await database(args.admin).rpc(
    "ensure_career_check_in",
    { p_user_id: args.userId }
  );
  if (error) throw new Error(error.message);
  return data ? readCareerSchedule({ ...args, scheduleId: data.id }) : null;
}

export async function readCareerCheckInContext(args: {
  admin: TalentAdminClient;
  userId: string;
}) {
  const schedule = await readCareerCheckIn(args);
  return schedule
    ? `Harper's periodic run (Harper's default; the person did not ask for it):\n${formatCareerSchedules([schedule])}`
    : "";
}

/**
 * Harper reaches out on its own only through the default periodic run (schedule_key career_check_in). While it is
 * paused or cancelled Harper does not contact them first: no runs, no mail, no recommendations of its own accord.
 * No other setting turns this on or off (2026-12-17). An account whose run is not created yet is not stopped.
 */
export const PERIODIC_RUN_KEY = "career_check_in";
/** The interval a new default run starts at (ensure_career_check_in). */
export const PERIODIC_RUN_START_DAYS = 3;
export function periodicContactOffSql(userIdExpression: string) {
  return `EXISTS (SELECT 1 FROM public.talent_agent_schedules periodic_run WHERE periodic_run.talent_id=${userIdExpression}
    AND periodic_run.schedule_key='${PERIODIC_RUN_KEY}' AND periodic_run.status IN ('paused','cancelled'))`;
}

export type PeriodicContact = { on: boolean; scheduleId: string | null; status: string | null; everyDays: number | null };

export async function readPeriodicContact(admin: TalentAdminClient, userId: string): Promise<PeriodicContact> {
  const { data, error } = await database(admin).from("talent_agent_schedules").select("id,status,interval_days")
    .eq("talent_id", userId).eq("schedule_key", PERIODIC_RUN_KEY).maybeSingle();
  if (error) throw new Error(error.message);
  // One default run per person (talent_agent_schedules_key).
  const row = data as { id: string; status: string; interval_days: number | null } | null;
  return {
    on: !row || !["paused", "cancelled"].includes(row.status),
    scheduleId: row?.id ?? null,
    status: row?.status ?? null,
    everyDays: row?.interval_days == null ? null : Number(row.interval_days),
  };
}

const SYSTEM_PAUSE_MARKERS = ["signupContactsDone", "externalPolicyPaused"];

/**
 * Turns Harper's own contact off or on: pauses or resumes the default run. Pausing keeps the reservation, so resuming
 * brings back the same cadence. Idempotent per requestId (write_career_schedule).
 */
export async function setPeriodicContact(args: {
  admin: TalentAdminClient;
  userId: string;
  on: boolean;
  requestId: string;
  conversationId?: string | null;
  sourceMessageId?: number;
  backgroundRunId?: string;
  actor?: "user" | "career_agent";
  reason?: string;
}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await readCareerCheckIn(args);
    if (!current) return null;
    const on = current.status === "active";
    // A pause the system made (after the signup runs, or the old setting) is lifted by a later message or by finishing
    // signup. Their own choice replaces it, so neither undoes what they chose.
    const refs = current.target_refs ?? {};
    const systemPause = SYSTEM_PAUSE_MARKERS.some((key) => key in refs);
    if (on === args.on && !systemPause) return current;
    try {
      return await writeCareerSchedule({
        admin: args.admin, userId: args.userId, conversationId: args.conversationId,
        requestId: `${args.requestId}:periodic-contact:${args.on ? "on" : "off"}`, sourceMessageId: args.sourceMessageId,
        backgroundRunId: args.backgroundRunId, actor: args.actor ?? "user",
        input: { action: on === args.on ? "update" : args.on ? "resume" : "pause", schedule_id: current.id,
          expected_revision: current.revision,
          ...(systemPause ? { target_refs: Object.fromEntries(Object.entries(refs).filter(([key]) => !SYSTEM_PAUSE_MARKERS.includes(key))) } : {}),
          ...(args.reason ? { reason: args.reason } : {}) },
      });
    } catch (error) {
      if (attempt || !(error instanceof Error && /revision conflict/i.test(error.message))) throw error;
    }
  }
  return null;
}

/**
 * The cadence the person chose themselves: the interval of the latest change to the default run made with a message
 * of theirs behind it. Harper may change the interval in a run without them; this is what it can go back to.
 */
export async function readOwnCadence(admin: TalentAdminClient, userId: string, scheduleId: string) {
  const { data, error } = await database(admin).from("talent_external_operations").select("request,created_at")
    .eq("user_id", userId).eq("kind", "career_schedule_mutation")
    // Theirs: asked for in a message, or set by them in settings.
    .eq("request->>schedule_id", scheduleId).or("request->>source_message_id.not.is.null,request->>actor.eq.user")
    .not("request->>interval_days", "is", null).order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  const days = Number((data ?? [])[0]?.request?.interval_days);
  return Number.isFinite(days) && days > 0 ? days : null;
}

/**
 * The person said how often Harper's periodic run should come ("weekly"). Instead of a
 * second recurring reservation, the run's interval changes (README 6.5). The same requestId makes a retry idempotent.
 * A change with their message behind it, or one they make in settings, is their own cadence (readOwnCadence); one Harper
 * makes in a run without them is Harper's, and a later run can go back to theirs.
 */
export async function setCareerPeriodicCadence(args: {
  admin: TalentAdminClient;
  userId: string;
  everyDays: number;
  requestId: string;
  conversationId?: string | null;
  sourceMessageId?: number;
  /** The background run that changed it, so /ops can read that run's conclusion as the reason. */
  backgroundRunId?: string;
  actor?: "user" | "career_agent";
  reason?: string;
}) {
  if (!Number.isFinite(args.everyDays) || args.everyDays <= 0)
    throw new Error("everyDays must be a positive number of days.");
  let schedule: CareerSchedule | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await readCareerCheckIn(args);
    if (!current || (current.interval_days === args.everyDays && !current.recurrence)) { schedule = current; break; }
    try {
      schedule = await writeCareerSchedule({
        admin: args.admin, userId: args.userId, conversationId: args.conversationId,
        requestId: `${args.requestId}:periodic-cadence`, sourceMessageId: args.sourceMessageId,
        backgroundRunId: args.backgroundRunId, actor: args.actor ?? "career_agent",
        input: { action: "update", schedule_id: current.id, expected_revision: current.revision, interval_days: args.everyDays,
          ...(args.reason ? { reason: args.reason } : {}) },
      });
      break;
    } catch (error) {
      // Another writer changed the reservation between the read and this update.
      if (attempt || !(error instanceof Error && /revision conflict/i.test(error.message))) throw error;
    }
  }
  return { schedule };
}

export function formatCareerSchedules(
  schedules: CareerSchedule[],
  nextOffset: number | null = null
) {
  return [
    `Schedule times: ${PROMPT_TIME_ZONE}.`,
    ...schedules.map((item) =>
      [
        `Schedule ${item.id}; revision ${item.revision}; ${item.status}; ${item.title}${item.schedule_key === PERIODIC_RUN_KEY ? "; Harper's default periodic run: while it is paused or cancelled Harper does not contact them first" : ""}`,
        `Instruction: ${item.instruction}`,
        `${item.status === "paused" || item.status === "cancelled" ? "Saved execution time (inactive)" : "Next execution"}: ${item.next_run_at ? formatLlmDateTime(item.next_run_at) : "none"}; recurrence: ${item.interval_days != null ? `every ${item.interval_days} days` : (item.recurrence ?? "one time")}; recurrence timezone: ${item.timezone}`,
        item.last_run_id
          ? `Last invocation: ${item.last_run_id}${item.last_run ? `; ${item.last_run.status}${item.last_run.completed_at ? `; ended ${formatLlmDateTime(item.last_run.completed_at)}` : ""}` : ""}`
          : "",
        item.last_change
          ? [
              `Last change: ${formatLlmDateTime(item.last_change.created_at)}; ${item.last_change.request.actor ?? "unspecified actor"}; action ${item.last_change.request.action ?? "unspecified"}.`,
              item.last_change.request.appliesTo === "future_occurrences"
                ? "This change applies to future occurrences; its originating invocation remains current."
                : "",
              typeof item.last_change.request.reason === "string"
                ? `Recorded change reason: ${item.last_change.request.reason}`
                : "",
              item.last_change.request.source_message_id
                ? `Source user message: ${item.last_change.request.source_message_id}.`
                : "",
              item.last_change.source_message_text
                ? `Original user message:\n${item.last_change.source_message_text}`
                : "",
              item.last_change.request.background_run_id
                ? `Source background invocation: ${item.last_change.request.background_run_id}.`
                : "",
            ]
              .filter(Boolean)
              .join("\n")
          : "",
        ...formatScheduleTargets(item.target_refs),
      ]
        .filter(Boolean)
        .join("\n")
    ),
    !schedules.length ? "No schedules found." : "",
    nextOffset !== null
      ? `More schedules: offset ${nextOffset}`
      : "End of schedules.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function collectDueCareerSchedules(args: {
  admin: TalentAdminClient;
  now?: Date;
  limit?: number;
}) {
  // Zero capacity defers collection without advancing any saved occurrence.
  // The dispatch endpoint still performs recovery and delivery maintenance.
  if (args.limit === 0) return { runIds: [] as string[] };
  const now = args.now ?? new Date();
  const { data, error } = await database(args.admin)
    .from("talent_agent_schedules")
    .select("*")
    .eq("status", "active")
    .lte("next_run_at", now.toISOString())
    .order("next_run_at")
    .order("id")
    .limit(args.limit ?? 100);
  if (error) throw new Error(error.message);
  const runIds: string[] = [];
  for (const item of (data ?? []) as CareerSchedule[]) {
    // Advance from the current wall time: downtime coalesces into one occurrence,
    // without a burst of missed emails. This is independent of the agent sending.
    const next = nextScheduleOccurrence(
      item.recurrence,
      item.timezone,
      now,
      item.interval_days
    );
    const { data: id, error: writeError } = await database(args.admin).rpc(
      "enqueue_career_schedule_occurrence",
      {
        p_id: item.id,
        p_expected_revision: item.revision,
        p_due_at: item.next_run_at,
        p_next_at: next,
      }
    );
    if (writeError) throw new Error(writeError.message);
    if (id) runIds.push(String(id));
  }
  return { runIds };
}

export async function collectDueCareerWork(args: {
  admin: TalentAdminClient;
  limit?: number;
  /** See collectCareerProcessing. */
  contactHours?: { from: number; until: number } | null;
}) {
  const { collectCareerProcessing } = await import("./daily");
  return collectCareerProcessing(args);
}
export {
  finishCareerSourceEvents,
  assertCareerSourceEventsCurrent,
  CareerSourceChangedError,
} from "../companies/server";

export async function readCareerScheduleFollowIndex(args: {
  admin: TalentAdminClient;
  userId: string;
}) {
  const { listCareerCompanyFollows, COMPANY_FOLLOW_COVERAGE } =
    await import("../companies/server");
  const [schedules, follows, checkIn] = await Promise.allSettled([
    listCareerSchedules({ ...args, limit: 12 }),
    listCareerCompanyFollows({ ...args, limit: 12 }),
    readCareerCheckInContext(args),
  ]);
  const hasCheckIn = checkIn.status === "fulfilled" && Boolean(checkIn.value);
  const indexedSchedules = schedules.status === "fulfilled"
    ? schedules.value.schedules.filter(item => !hasCheckIn || item.schedule_key !== "career_check_in")
    : [];
  const shownSchedules = indexedSchedules.length + Number(hasCheckIn);
  return [
    `Saved Career work (times: ${PROMPT_TIME_ZONE}):`,
    checkIn.status === "fulfilled"
      ? checkIn.value
      : "Harper's periodic run could not be read. Its timing and active state are unknown; read it before changing it.",
    schedules.status === "fulfilled" ? `Saved schedules (${listCoverage(shownSchedules, schedules.value.total != null ? shownSchedules < schedules.value.total : null)}${hasCheckIn ? "; includes the periodic run above" : ""}):` : "",
    ...(schedules.status === "fulfilled"
      ? indexedSchedules
          .map(
            (item) =>
              `- Schedule ${item.id}; revision ${item.revision}; ${item.status}; ${item.title}; next ${item.next_run_at ? formatLlmDateTime(item.next_run_at) : "none"}.`
          )
      : ["Other schedules could not be read."]),
    follows.status === "fulfilled" ? `Company follows (${listCoverage(follows.value.follows.length, follows.value.nextOffset !== null)}):` : "Company follows unavailable.",
    ...(follows.status === "fulfilled"
      ? follows.value.follows.map(
          (item) =>
            `- Follow ${item.id}; revision ${item.revision}; ${item.workspace?.company_name ?? item.company?.name ?? "company"}; scope ${item.scope}; company_db_id ${item.company_db_id ?? "none"}${item.company_workspace_id ? `; company_workspace_id ${item.company_workspace_id}` : ""}.`
        )
      : []),
    follows.status === "fulfilled" && follows.value.follows.length
      ? COMPANY_FOLLOW_COVERAGE
      : "",
    (schedules.status === "fulfilled" && schedules.value.nextOffset !== null) ||
    (follows.status === "fulfilled" && follows.value.nextOffset !== null)
      ? "Additional saved work exists. Use list_schedules or follow_company action=list."
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
