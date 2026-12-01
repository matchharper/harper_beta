/**
 * What a run woken by a waiting introduction starts from (daily source introduction_waiting, migration
 * 20261201130000; Shaun 12/01). The person may hear when the introduction reached the company, that the company opened
 * their profile (the same record their activity shows), that no decision has come, and how long companies usually take
 * to decide. Nothing else about the company's activity is read here, so nothing else can reach them: not who opened the
 * profile or how often, not what the company's agent wrote, not the company's other candidates, not its notes.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { formatLlmDateTime, formatLlmElapsed } from "@/lib/llm/promptDateTime";
import type { CareerBackgroundRun } from "./types";

type WaitingSource = { roleId: string; recommendationId: string; sentAt: string };

function waitingSources(run: CareerBackgroundRun): WaitingSource[] {
  const events: Array<Record<string, any>> = Array.isArray(run.trigger_payload?.sourceEvents) ? run.trigger_payload.sourceEvents : [];
  return events.flatMap((event) => {
    if (event.sourceKind !== "introduction_waiting") return [];
    const roleId = String((Array.isArray(event.roleIds) ? event.roleIds[0] : "") ?? "").trim();
    const recommendationId = String(event.recommendationId ?? event.sourceId ?? "").trim();
    const sentAt = String(event.sentAt ?? "").trim();
    return roleId && recommendationId && sentAt ? [{ roleId, recommendationId, sentAt }] : [];
  });
}

/** How long companies took to decide on Harper introductions in the last 60 days, when they decided. */
export const INTRODUCTION_DECISION_TIMING_SQL = `SELECT
    percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (d.decided_at - s.sent_at)) / 86400.0) AS median_days,
    count(*) AS decided
  FROM (SELECT DISTINCT ON (p.talent_id, p.role_id) p.talent_id, p.role_id, p.created_at AS sent_at
    FROM public.talent_progress p
    WHERE p.kind = 'intro_to_company' AND p.created_at > now() - interval '60 days'
    ORDER BY p.talent_id, p.role_id, p.created_at) s
  CROSS JOIN LATERAL (SELECT min(o.created_at) AS decided_at FROM public.talent_progress o
    WHERE o.talent_id = s.talent_id AND o.role_id = s.role_id AND o.kind = 'org_stage_change' AND o.created_at > s.sent_at) d
  WHERE d.decided_at IS NOT NULL`;

export function formatDecisionTiming(row: { median_days?: unknown; decided?: unknown } | undefined) {
  const median = Number(row?.median_days);
  const decided = Number(row?.decided);
  if (!Number.isFinite(median) || !Number.isFinite(decided) || decided < 10) return "";
  return `When companies decided on a Harper introduction in the last 60 days, half decided within ${median < 1 ? "a day" : `${Math.round(median)} days`} of receiving it.`;
}

export async function readIntroductionWaitingFacts(admin: TalentAdminClient, run: CareerBackgroundRun, now = new Date()) {
  const sources = waitingSources(run);
  if (!sources.length) return "";
  const db = admin as any;
  const lines = await Promise.all(sources.map(async (source) => {
    const [{ data: role }, { data: view }] = await Promise.all([
      db.from("company_roles").select("name, company:company_workspace(company_name)").eq("role_id", source.roleId).maybeSingle(),
      // The record the candidate's own activity shows (org/candidateProfileView.ts).
      db.from("talent_progress").select("created_at").eq("talent_id", run.talent_id).eq("role_id", source.roleId)
        .eq("kind", "company_profile_viewed").limit(1).maybeSingle(),
    ]);
    const label = [role?.name, role?.company?.company_name].filter(Boolean).join(" at ") || "A Harper-connected role";
    const ago = formatLlmElapsed(source.sentAt, now);
    // Only that the company opened it may reach them; no record says nothing either way (the record starts with the
    // 12/01 migration, so an earlier view is simply not on it).
    return [
      `- ${label} (role ${source.roleId}): the introduction reached the company ${formatLlmDateTime(source.sentAt)}${ago ? ` (${ago})` : ""}; no decision from the company since.`,
      view?.created_at ? `  The company opened their profile ${formatLlmDateTime(view.created_at)}.` : "",
    ].filter(Boolean).join("\n");
  }));
  const { executeSql } = await import("@/lib/externalRecommendationsV2/retrieval");
  const [timing] = await executeSql<{ median_days: unknown; decided: unknown }>(admin, INTRODUCTION_DECISION_TIMING_SQL, 1)
    .catch(() => [] as Array<{ median_days: unknown; decided: unknown }>);
  return [
    "## Introductions waiting for the company's decision (times: Asia/Seoul)",
    ...lines,
    formatDecisionTiming(timing),
  ].filter(Boolean).join("\n");
}
