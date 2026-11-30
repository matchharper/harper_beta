import { TOOL_DESCRIPTIONS } from "@/lib/llm/toolDescriptions";
import { createHash } from "node:crypto";
import type {
  TalentToolDefinition,
  TalentToolExecutionContext,
} from "@/lib/talentOnboarding/tools";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import {
  listCareerSchedules,
  readCareerSchedule,
  writeCareerSchedule,
  formatCareerSchedules,
  savePeriodicIntervalSetting,
} from "./server";
const base = (context: TalentToolExecutionContext | undefined) => {
  if (!context?.admin || !context.userId)
    throw new Error("Authenticated Career user required.");
  return {
    admin: context.admin as TalentAdminClient,
    userId: context.userId,
    conversationId: context.conversationId,
  };
};
export const CAREER_SCHEDULE_TOOLS: Record<string, TalentToolDefinition> = {
  list_schedules: {
    name: "list_schedules",
    channels: ["chat", "voice"],
    description: TOOL_DESCRIPTIONS.list_schedules,
    parameters: {
      type: "object",
      properties: {
        status: { type: "string" },
        offset: { type: "integer", minimum: 0 },
      },
      additionalProperties: false,
    },
    async execute(input, context) {
      const result = await listCareerSchedules({
        ...base(context),
        status: input.status as string | undefined,
        offset: input.offset as number | undefined,
      });
      return {
        ...result,
        modelOutput: formatCareerSchedules(result.schedules, result.nextOffset),
      };
    },
  },
  read_schedule: {
    name: "read_schedule",
    channels: ["chat", "voice"],
    description: TOOL_DESCRIPTIONS.read_schedule,
    parameters: {
      type: "object",
      properties: { schedule_id: { type: "string" } },
      required: ["schedule_id"],
      additionalProperties: false,
    },
    async execute(input, context) {
      const schedule = await readCareerSchedule({
        ...base(context),
        scheduleId: String(input.schedule_id),
      });
      return { schedule, modelOutput: formatCareerSchedules([schedule]) };
    },
  },
  upsert_schedule: {
    name: "upsert_schedule",
    channels: ["chat", "voice"],
    description: TOOL_DESCRIPTIONS.upsert_schedule,
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["create", "update", "pause", "resume", "cancel"],
        },
        schedule_id: { type: "string" },
        expected_revision: { type: "integer" },
        title: { type: "string" },
        instruction: { type: "string", description: "The delegated outcome and user-specific boundaries for the future invocation. Refer to current Brief and source records for changing facts. Shared agent/tool policy remains in its original guides rather than being copied into this task instruction." },
        target_refs: {
          type: "object",
          description:
            "Optional durable subject references. Set matchingId to the owned matching when continuing its research. Set flexibleTiming=true only when execution may move within the same Korea calendar day to combine with other pending work. Omit or set false for a user-requested exact time or time-dependent action. Set meetingScheduleIds to exact appointment IDs for preparation/reminders; current appointment facts are reloaded at execution. For delegated ongoing discovery, discovery contains delivery_mode (on_change or scheduled), queries (public market queries), source_refs, and context_refs (current personal purpose/criteria documents). A regular schedule remains responsible for broad discovery beyond approximate change routing. To revisit an existing company-requested follow-up, set companyFollowupIds to its exact followup IDs; current pending requests will be read again at execution.",
        },
        timezone: { type: "string" },
        next_run_at: {
          type: ["string", "null"],
          description: "Absolute next occurrence, including timezone offset.",
        },
        recurrence: {
          type: ["string", "null"],
          description:
            "Calendar cron rule in timezone. Setting it replaces interval_days.",
        },
        interval_days: {
          type: ["number", "null"],
          description:
            "Elapsed days between checks; may be fractional. Setting it replaces cron recurrence. Clear both repetition fields for one-time work.",
        },
        reason: {
          type: "string",
          description:
            "Reason for this schedule change, including the user instruction or observed context it follows.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    async execute(input, context) {
      const requestId = `${context?.resumeRequestId ?? context?.userMessageId ?? context?.toolCallId}:schedule:${createHash("sha256").update(JSON.stringify(input)).digest("hex")}`;
      const schedule = await writeCareerSchedule({
        ...base(context),
        requestId,
        input,
        actor: "career_agent",
        backgroundRunId: context?.backgroundInvocation?.runId,
        sourceMessageId:
          Number(context?.userMessageId) > 0
            ? Number(context?.userMessageId)
            : undefined,
      });
      // A cadence for Harper's periodic run set while the person is in the conversation
      // is theirs, so the setting follows it. A background run adjusting its own
      // timing leaves the person's setting alone.
      const everyDays = Number(input.interval_days);
      const periodicIntervalDays = schedule.schedule_key === "career_check_in" && !context?.backgroundInvocation &&
        input.interval_days != null && Number.isFinite(everyDays) && everyDays > 0
        ? await savePeriodicIntervalSetting(base(context).admin, base(context).userId, everyDays)
        : null;
      return {
        schedule,
        modelOutput: [
          `Schedule saved.\n${formatCareerSchedules([schedule])}`,
          periodicIntervalDays !== null ? `Their periodic-run setting is now every ${periodicIntervalDays} days.` : "",
        ].filter(Boolean).join("\n"),
      };
    },
  },
};
