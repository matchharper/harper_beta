import { CLAUDE_HAIKU_MODEL } from "@/lib/llm/modelConfig";
import type { CareerBackgroundRun } from "./types";
import type { CareerPreloadSelection } from "../capabilities/decisions";

/** The source-event runtime and evaluation use the same initial capabilities. */
export const CAREER_BACKGROUND_PRELOAD: CareerPreloadSelection = {
  capabilityIds: ["schedules", "career_delivery", "company_contact"],
  handbookIds: ["proactive_career"], status: "selected", elapsedMs: 0,
};

/** Scheduled work recommends and publishes. Without the opportunity tools from the
 * first call it only had web search and open_url, so it never reached saved searches. */
export const CAREER_SCHEDULED_PRELOAD: CareerPreloadSelection = {
  capabilityIds: [...CAREER_BACKGROUND_PRELOAD.capabilityIds, "opportunities"],
  handbookIds: [...CAREER_BACKGROUND_PRELOAD.handbookIds, "opportunity_search"],
  status: "selected", elapsedMs: 0,
};

export function careerBackgroundPreload(invocation?: { scheduledWork?: boolean } | null) {
  return invocation?.scheduledWork ? CAREER_SCHEDULED_PRELOAD : CAREER_BACKGROUND_PRELOAD;
}

type PeriodicSource = { sourceKind?: string; sourceId?: string; scheduleKey?: string | null; intervalDays?: number | null; targetRefs?: { periodicMandate?: boolean } };

/** The source event of Harper's default periodic run: the account reservation
 * (schedule_key career_check_in). Rows written by migration 20261125100000 also
 * carry targetRefs.periodicMandate; older source events have only the key. */
export function periodicSourceOf(run: Pick<CareerBackgroundRun, "trigger_payload">): PeriodicSource | null {
  const events: PeriodicSource[] = Array.isArray(run.trigger_payload?.sourceEvents) ? run.trigger_payload.sourceEvents : [];
  return events.find(event => event?.sourceKind === "schedule" &&
    (event.scheduleKey === "career_check_in" || event.targetRefs?.periodicMandate === true)) ?? null;
}

export function isCareerPeriodicRun(run: Pick<CareerBackgroundRun, "trigger_payload">) {
  return periodicSourceOf(run) !== null;
}

/** Scheduled work that continues opportunity discovery: Harper's periodic run, a
 * reservation on a matching, or changed public resources for an active search. */
export function isCareerDiscoveryRun(run: Pick<CareerBackgroundRun, "trigger_payload">) {
  const events = run.trigger_payload?.sourceEvents ?? [];
  return isCareerPeriodicRun(run) || events.some((event: { sourceKind?: string; targetRefs?: { matchingId?: string } }) =>
    event.sourceKind === "public_discovery" || Boolean(event.targetRefs?.matchingId));
}

export function isScheduledCareerRun(run: Pick<CareerBackgroundRun, "trigger" | "trigger_payload">) {
  if (run.trigger === "career_schedule_due" || run.trigger === "career_daily_due") return true;
  if (run.trigger !== "career_source_reconciled") return false;
  const events = run.trigger_payload.sourceEvents ?? [];
  return events.some((event: { sourceKind: string; dailySourceId?: string }) =>
    event.sourceKind === "schedule" || event.dailySourceId
  ) && !events.some((event: { sourceKind: string }) => event.sourceKind === "agent_contact");
}

export function getScheduledCareerModelOptions(
  configuredModel = process.env.CAREER_SCHEDULED_AGENT_MODEL
) {
  // Scheduled runs wake hundreds of talents a day. Falling back to the chat
  // default (gpt-6.1-terra, high effort) raised daily OpenAI cost about 2.6x
  // after the 2026-11-20 release, so an unset value keeps Haiku.
  const assistantModel = configuredModel?.trim() || CLAUDE_HAIKU_MODEL;
  return {
    assistantModel,
    // Haiku 5.5's own default is medium. At medium, scheduled runs did not look
    // beyond the gathered candidates and ranked mismatched roles first, so they
    // run at high (user decision, 2026-11-26).
    assistantAnthropicEffort: assistantModel === CLAUDE_HAIKU_MODEL ? "high" as const : undefined,
    assistantOpenAIResponsesReasoningEffort: "high" as const,
  };
}
