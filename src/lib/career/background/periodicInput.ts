/**
 * Input of Harper's default periodic run (docs/harper-redesign/implementation-plan-ko.md B7;
 * research_notes/harper-agent-redesign/README.md 6.5, 6.10).
 *
 * Code decides when a step counts as stalled and which facts changed since the last
 * run; Harper decides what, if anything, to do about them. Every fact is read from the
 * tables directly, so this works whether or not migration 20261125100000 is applied.
 * Settings are facts here, never reasons to skip the run.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { executeSql } from "@/lib/externalRecommendationsV2/retrieval";
import { expiredExternalRoleSql } from "@/lib/externalRecommendationsV2/roleSql";
import { sqlLiteral } from "@/lib/sqlLiteral";
import { normalizeFeedback } from "@/lib/career/opportunityFacts";
import { formatLlmDateTime, formatLlmElapsed, PROMPT_TIME_ZONE } from "@/lib/llm/promptDateTime";
import { readCareerReengagementOpportunities, type ReengagementCandidateFacts } from "../reengagementOpportunities";
import { findClosedPostings } from "../matching/postingLiveness";
import { searchRecentPostings } from "./recentPostings";
import { DIVIDED_HEADING, readDividedCandidates } from "./categoryCandidates";
import { FOUND_NUMBERS } from "@/lib/connections/found";
import { connectionsOn } from "@/lib/connections/store";
import { onlySignupKind } from "../workspace/adapters/profile";
import { renderCompanyCards } from "../companies/card";
import { readCompanySignals } from "../companies/signals";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";
import { readPeriodicConclusion } from "./conclusions";
import { readLinkedinRecheck, type LinkedinRecheck } from "./linkedinRecheck";
import { periodicSourceOf } from "./scheduledModel";
import { readSharedFeed } from "./sharedFeed";
import type { CareerBackgroundRun } from "./types";

/** How long a step may sit unchanged before the periodic run sees it as stalled.
 * Starting values; README 6.10 says to set them from the funnel metrics. */
export const STALL_AFTER_DAYS = {
  interested_no_next_step: 3,
  prepared_not_approved: 2,
  applied_no_reply: 7,
  connected_no_answer: 3,
} as const;
/** A step unchanged for longer than this is past history, not a next step. */
export const STALL_MAX_AGE_DAYS = 45;
/** Window for changes and signals when no earlier periodic run is recorded. */
export const FIRST_RUN_LOOKBACK_DAYS = 7;
/** Recent recommendations listed in one run's input; the rest are counted. */
export const RECENT_RECOMMENDATIONS_SHOWN = 10;

/** The latest recommendations with the reaction to each, newest first. No LIMIT of its own:
 * execute_raw_sql appends `LIMIT n OFFSET m` to the query it is given, and executeSql passes
 * RECENT_RECOMMENDATIONS_SHOWN as that limit. */
export function recentRecommendationsSql(userId: string) {
  const owner = `${sqlLiteral(userId)}::uuid`;
  return `SELECT r.id, r.role_id, cr.name AS role_name, coalesce(cw.company_name, rw.company_name) AS company_name,
      r.recommended_at, r.feedback, r.feedback_reason, r.saved_stage, r.processed_stage,
      count(*) OVER () AS total
    FROM public.talent_opportunity_recommendation r
    LEFT JOIN public.company_roles cr ON cr.role_id=r.role_id
    LEFT JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id
    LEFT JOIN public.company_workspace rw ON rw.company_workspace_id=r.company_workspace_id
    WHERE r.talent_id=${owner} AND r.dismissed_at IS NULL
    ORDER BY r.recommended_at DESC, r.id`;
}

/** One line per recent recommendation with its reaction, newest first; a read failure says so. */
export async function readRecentRecommendations(admin: TalentAdminClient, userId: string, now: Date): Promise<string[]> {
  try {
    const rows = await executeSql<Row>(admin, recentRecommendationsSql(userId), RECENT_RECOMMENDATIONS_SHOWN);
    return [
      ...rows.map(row => {
        const feedback = normalizeFeedback(row.feedback);
        const reaction = feedback
          ? `they marked it ${feedback}${row.feedback_reason ? ` ("${String(row.feedback_reason).replace(/\s+/g, " ").trim()}")` : ""}`
          : "no reaction yet";
        const stages = [row.processed_stage ? `Harper-connected stage ${row.processed_stage}` : "", row.saved_stage ? `stage on their Career screen ${row.saved_stage}` : ""].filter(Boolean);
        return `${dated(row.recommended_at, now)}: ${roleLabel(row)}${row.role_id ? ` (role ${row.role_id})` : ""}; ${[reaction, ...stages].join("; ")}.`;
      }),
      ...more(Number(rows[0]?.total ?? 0), rows.length, "earlier recommendations"),
    ];
  } catch {
    return ["Their recent recommendations could not be read; whether there are any is unknown."];
  }
}

/** How far back a visit is looked for: the visit log is indexed by time, so the read is bounded. */
export const ACTIVITY_LOOKBACK_DAYS = 90;
/** What a person sends to Harper's chat themselves: typed messages and chat buttons (the same set as /ops,
 * periodicCadenceMetrics.server.ts). */
const OWN_CHAT_MESSAGE_TYPES = ["chat", TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST, "agent_introduction_action", "career_form_response"];

/** When they signed up, when they last did something themselves (a visit, a chat message, a reply to an email, a
 * reaction to a recommendation) and how many emails Harper has sent since. Everything is read up to `now`, so a
 * replayed run sees what the original saw. Visits follow /ops: login_completed and the career_ logs Harper did not write. */
export function activitySql(userId: string, now: Date) {
  const owner = `${sqlLiteral(userId)}::uuid`;
  const at = `${sqlLiteral(now.toISOString())}::timestamptz`;
  return `SELECT a.*, (SELECT count(*) FROM public.career_email_messages m
      WHERE m.talent_id=${owner} AND m.direction='outbound' AND m.status='sent' AND m.mail_type='career_agent'
        AND m.occurred_at>greatest(a.signed_up_at,a.visited_at,a.wrote_at,a.replied_at,a.reacted_at) AND m.occurred_at<=${at})::int AS emails_since
    FROM (SELECT u.created_at AS signed_up_at,
      (SELECT max(l.created_at) FROM public.logs l WHERE l.user_id=${owner}
        AND l.created_at>${at}-make_interval(days => ${ACTIVITY_LOOKBACK_DAYS}) AND l.created_at<=${at}
        AND (l.type='login_completed' OR left(coalesce(l.type,''),7)='career_')
        AND left(coalesce(l.type,''),16)<>'career_tool_call' AND coalesce(l.type,'')<>'career_provider_usage') AS visited_at,
      (SELECT max(m.created_at) FROM public.talent_messages m WHERE m.user_id=${owner} AND m.role='user' AND m.created_at<=${at}
        AND coalesce(m.message_type,'chat') IN (${OWN_CHAT_MESSAGE_TYPES.map(type => sqlLiteral(type)).join(",")})) AS wrote_at,
      (SELECT max(e.occurred_at) FROM public.career_email_messages e WHERE e.talent_id=${owner}
        AND e.direction='inbound' AND e.mail_type='inbound_reply' AND e.occurred_at<=${at}) AS replied_at,
      (SELECT max(r.feedback_at) FROM public.talent_opportunity_recommendation r WHERE r.talent_id=${owner} AND r.feedback_at<=${at}) AS reacted_at
      FROM public.talent_users u WHERE u.user_id=${owner}) a`;
}

/** The activity facts as lines; a read failure says so. */
export async function readActivity(admin: TalentAdminClient, userId: string, now: Date): Promise<string[]> {
  try {
    const [row] = await executeSql<Row>(admin, activitySql(userId, now), 1);
    if (!row) return ["When they signed up and when they last acted could not be read."];
    const last = (label: string, value: unknown, none: string) => value ? `${label} ${dated(value, now)}` : none;
    return [
      row.signed_up_at ? `Signed up ${dated(row.signed_up_at, now)}.` : "",
      `${[
        last("Last visit to Harper", row.visited_at, `no visit to Harper in the last ${ACTIVITY_LOOKBACK_DAYS} days`),
        last("last chat message", row.wrote_at, "no chat message yet"),
        last("last reply to an email from Harper", row.replied_at, "no reply to an email yet"),
        last("last reaction to a recommendation", row.reacted_at, "no reaction to a recommendation yet"),
      ].join("; ")}.`.replace(/^./, first => first.toUpperCase()),
      `Emails Harper has sent them since the latest of these: ${Number(row.emails_since) || 0}.`,
    ].filter(Boolean);
  } catch {
    return ["When they signed up and when they last acted could not be read."];
  }
}

/** Items listed per fact group in one run's input; the rest are counted. The
 * periodic run reads with the background budget (README "읽기와 맥락 계약"). */
export const FACTS_SHOWN = { followChanges: 20, hiringSignals: 10, stalled: 10, closingSoon: 5 } as const;
/** How far ahead a deadline counts as closing soon. */
const CLOSING_SOON_DAYS = 14;
/** Latest signals read per followed company; older ones are counted by the reader. */
const SIGNALS_PER_COMPANY = 3;

export type StalledStep = {
  kind: "interested_no_next_step" | "prepared_not_approved" | "applied_no_reply" | "connected_no_answer";
  target: string;
  lastChangeAt: string;
  /** kind:target:lastChangeAt — the same stall wakes Harper once. */
  key: string;
  facts: string[];
};

export type PeriodicRunFacts = {
  since: string | null;
  /** Top unrecommended candidates with their company cards; the list says once that its roles are hiring (채용 중). */
  candidates: string;
  /** How many candidates the list held and its highest fit; null when the list could not be read. Kept with the run
   * (recordPeriodicCoverage) for /ops, never shown to Harper. */
  candidateFacts: ReengagementCandidateFacts | null;
  /** For someone with connections: paid work from job boards that is not a full-time job, which this run may put on their page. "" when there is none. */
  foundWork?: string;
  followChanges: string[];
  hiringSignals: string[];
  /** Opportunities they liked or saved but haven't applied to, by the nearest deadline. */
  closingSoon: string[];
  stalled: StalledStep[];
  unchangedStalledCount: number;
  previousConclusion: string;
  settings: string[];
  /** The run's cadence. Whatever the reservation's text says, this is Harper's default
   * run, not something the person asked for (events render it as a fact). */
  everyDays: number | null;
  /** New stalled steps beyond FACTS_SHOWN.stalled; they are listed in a later run. */
  stalledNotShown: number;
  /** Cards of the companies named in the facts above that the candidates do not already carry. */
  companyCards: string[];
  /** Sections from the shared pool of things worth passing on (sharedFeed.ts); empty without the pool. */
  sharedFeed: string[];
  /** What was recommended to them most recently and how they reacted (redesign README 6.1 item 6). The
   * candidates leave out what was already recommended, so without this the run can't tell a past
   * recommendation from one it has no record of. */
  recentRecommendations: string[];
  /** When they signed up, when they last acted and how many emails went out since (readActivity). The run decides
   * from these when a silence is long; without them it could only guess from the conversation. */
  activity: string[];
  /** Their LinkedIn profile as it reads today, about once a month for someone whose saved profile has not changed
   * (linkedinRecheck.ts); null when this run brings none. */
  linkedin: LinkedinRecheck | null;
};

type Row = Record<string, any>;
type CoreFacts = {
  setting: Row | null;
  schedule: Row | null;
  since: string | null;
  windowStart: string;
  seenKeys: string[] | null;
  followChanges: Row[];
  followChangeCount: number;
  followWorkspaceIds: string[];
  closingSoon: Row[];
  stalls: Row[];
};

export type PeriodicInputDeps = {
  candidates: typeof readCareerReengagementOpportunities;
  signals: typeof readCompanySignals;
  cards: typeof renderCompanyCards;
  conclusion: typeof readPeriodicConclusion;
  feed: typeof readSharedFeed;
  linkedin?: typeof readLinkedinRecheck;
  /** Asks the top candidates' job sites which postings have closed; without it the list is as the database has it. */
  closedPostings?: typeof findClosedPostings;
  /** The search of recently posted roles that opens the run; without it the run starts from its saved candidates alone. */
  recentPostings?: typeof searchRecentPostings;
  /** The candidates of someone whose opportunities page is divided into categories, place by place; null for everyone else. */
  divided?: typeof readDividedCandidates;
  /** Paid work from job boards that is not a full-time job, for someone with connections (workspace/adapters/found.ts): a section, or "". */
  found?: (person: { admin: TalentAdminClient; userId: string }, args: { runId: string; limit: number; now: Date }) => Promise<string>;
};
// Read when a run needs it: the workspace's adapters load much that building these facts does not.
const readFoundWork: NonNullable<PeriodicInputDeps["found"]> = async (person, args) =>
  (await import("@/lib/career/workspace/adapters/found")).foundForDefaultRun(person, args);
const DEPENDENCIES: PeriodicInputDeps = {
  candidates: readCareerReengagementOpportunities,
  signals: readCompanySignals,
  cards: renderCompanyCards,
  conclusion: readPeriodicConclusion,
  feed: readSharedFeed,
  linkedin: readLinkedinRecheck,
  closedPostings: findClosedPostings,
  recentPostings: searchRecentPostings,
  divided: readDividedCandidates,
  found: readFoundWork,
};

/** Workspaces of the companies the person liked, kept, saved, applied to or was connected with. */
async function savedCompanyWorkspaceIds(admin: TalentAdminClient, userId: string): Promise<string[]> {
  const { data, error } = await Promise.resolve().then(() => (admin as any).from("talent_opportunity_recommendation")
    .select("company_workspace_id,feedback,saved_stage").eq("talent_id", userId)).catch((cause: unknown) => ({ data: null, error: cause }));
  // Without them the run still has the companies they follow; nothing else depends on this list.
  if (error || !Array.isArray(data)) return [];
  return [...new Set(data.filter((row: Row) => row.company_workspace_id
    && (["like", "keep"].includes(row.feedback) || ["saved", "applied", "connected"].includes(row.saved_stage)))
    .map((row: Row) => String(row.company_workspace_id)))];
}

const days = (count: number) => `make_interval(days => ${count})`;
const closedAt = (alias: string) =>
  `coalesce(${alias}.expired_at, CASE WHEN ${alias}.expires_at<=now() THEN ${alias}.expires_at END, ${alias}.updated_at)`;
const roleRefsContain = (alias: string, roleId: string) =>
  `(jsonb_typeof(${alias}.request->'role_refs')='array' AND ${alias}.request->'role_refs' ? ${roleId})`;

/** One read of everything code decides for this run. Raw SQL so it runs through the
 * same reader as the candidates and needs no new database function. */
export function periodicFactsSql(args: { userId: string; runId: string; scheduleId: string | null; now: Date }) {
  const owner = `${sqlLiteral(args.userId)}::uuid`;
  const run = `${sqlLiteral(args.runId)}::uuid`;
  const now = `${sqlLiteral(args.now.toISOString())}::timestamptz`;
  const schedule = args.scheduleId ? `${sqlLiteral(args.scheduleId)}::uuid` : "NULL::uuid";
  const blocked = (alias: string) => `NOT EXISTS (SELECT 1 FROM setting s, unnest(coalesce(s.blocked_companies,'{}'::text[])) b(name)
      WHERE lower(btrim(b.name)) IN (lower(btrim(${alias}.company_name)),lower(btrim(coalesce(${alias}.published_name,''))),${alias}.company_workspace_id::text))`;
  return `
  WITH setting AS (
    SELECT s.status,s.profile_visibility,s.engagement_types,s.blocked_companies
    FROM public.talent_setting s WHERE s.user_id=${owner}
  ), schedule AS (
    SELECT s.id,s.interval_days,s.status FROM public.talent_agent_schedules s
    WHERE s.talent_id=${owner} AND (s.id=${schedule} OR (${schedule} IS NULL AND s.schedule_key='career_check_in'))
    LIMIT 1
  ), previous AS MATERIALIZED (
    SELECT r.created_at,r.coverage FROM public.opportunity_discovery_run r
    WHERE r.talent_id=${owner} AND r.id<>${run} AND r.status='completed'
      AND r.created_at>${now}-${days(STALL_MAX_AGE_DAYS)}
      AND (r.coverage ? 'periodic' OR r.trigger_payload->'sourceEvents' @> jsonb_build_array(
        jsonb_build_object('sourceKind','schedule','sourceId',(SELECT id::text FROM schedule))))
  ), since AS (
    SELECT max(coalesce((p.coverage->'periodic'->>'builtAt')::timestamptz,p.created_at)) AS at FROM previous p
  ), window_start AS (
    SELECT coalesce((SELECT at FROM since),${now}-${days(FIRST_RUN_LOOKBACK_DAYS)}) AS at
  ), seen AS (
    SELECT array_agg(DISTINCT k.value) AS keys FROM previous p
    CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(p.coverage->'periodic'->'stallKeys')='array'
      THEN p.coverage->'periodic'->'stallKeys' ELSE '[]'::jsonb END) k(value)
  ), follows AS MATERIALIZED (
    SELECT f.scope,f.company_db_id,f.company_workspace_id,nullif(btrim(f.instruction),'') AS instruction FROM public.talent_company_follow f
    WHERE f.talent_id=${owner} AND f.unfollowed_at IS NULL
  ), follow_workspaces AS MATERIALIZED (
    -- What they asked for when following ("tell me when it posts a backend role") travels with the company's changes.
    SELECT cw.company_workspace_id,cw.company_name,string_agg(DISTINCT f.instruction,' / ') AS instruction FROM follows f
    JOIN public.company_workspace cw ON (f.scope='workspace' AND cw.company_workspace_id=f.company_workspace_id)
      OR (f.scope='company' AND cw.company_db_id=f.company_db_id)
    WHERE ${blocked("cw")} AND (cw.private_to_talent_id IS NULL OR cw.private_to_talent_id=${owner})
    GROUP BY cw.company_workspace_id,cw.company_name
  ), follow_changes AS MATERIALIZED (
    SELECT * FROM (
      SELECT cr.role_id,cr.name,cr.posted_at,fw.company_name,fw.company_workspace_id,fw.instruction,
        CASE WHEN ${expiredExternalRoleSql("cr")} THEN ${closedAt("cr")} END AS closed_at,
        greatest(cr.created_at,cr.posted_at) AS opened_at,
        EXISTS(SELECT 1 FROM public.talent_opportunity_recommendation p WHERE p.talent_id=${owner} AND p.role_id=cr.role_id) AS recommended
      FROM follow_workspaces fw JOIN public.company_roles cr ON cr.company_workspace_id=fw.company_workspace_id
      WHERE cr.source_type='external' AND coalesce(cr.source_provider,'')<>'user_submitted'
        AND coalesce(lower(btrim(cr.information->>'testOnly')),'') NOT IN ('true','1','yes','on')
    ) r WHERE (r.closed_at IS NULL AND r.opened_at>(SELECT at FROM window_start))
      OR (r.closed_at IS NOT NULL AND r.closed_at>(SELECT at FROM window_start))
  ), closing_soon AS MATERIALIZED (
    SELECT r.role_id,cr.name,cw.company_name,cr.expires_at,(r.feedback IN ('like','positive')) AS liked
    FROM public.talent_opportunity_recommendation r
    JOIN public.company_roles cr ON cr.role_id=r.role_id
    LEFT JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id
    WHERE r.talent_id=${owner} AND r.dismissed_at IS NULL
      AND (r.feedback IN ('like','positive') OR r.saved_stage='saved')
      AND coalesce(r.saved_stage,'') NOT IN ('applied','connected','offer','closed','hidden')
      AND NOT coalesce(cr.is_expired,false) AND cr.expires_at>${now} AND cr.expires_at<${now}+${days(CLOSING_SOON_DAYS)}
    ORDER BY cr.expires_at,r.role_id LIMIT ${FACTS_SHOWN.closingSoon}
  ), activity AS MATERIALIZED (
    SELECT r.id,r.role_id,r.saved_stage,cr.name AS role_name,
      coalesce(cw.company_name,rw.company_name) AS company_name,
      coalesce(cr.company_workspace_id,r.company_workspace_id) AS company_workspace_id,
      (cr.role_id IS NOT NULL AND ${expiredExternalRoleSql("cr")}) AS closed,
      greatest(r.feedback_at,r.recommended_at,
        (SELECT max(p.created_at) FROM public.talent_progress p WHERE p.recommendation_id=r.id),
        (SELECT max(o.created_at) FROM public.talent_external_operations o
          WHERE o.user_id=${owner} AND o.kind='browser_run' AND ${roleRefsContain("o", "r.role_id::text")})) AS last_change_at,
      EXISTS(SELECT 1 FROM public.talent_external_operations o WHERE o.user_id=${owner} AND o.kind='browser_run'
        AND o.status='completed' AND ${roleRefsContain("o", "r.role_id::text")}) AS application_started
    FROM public.talent_opportunity_recommendation r
    LEFT JOIN public.company_roles cr ON cr.role_id=r.role_id
    LEFT JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id
    LEFT JOIN public.company_workspace rw ON rw.company_workspace_id=r.company_workspace_id
    -- A Harper-connected process under way (processed_stage) is the company's move; the daily check follows it.
    WHERE r.talent_id=${owner} AND r.dismissed_at IS NULL AND r.processed_stage IS NULL
      AND (r.feedback='like' OR r.saved_stage IN ('saved','applied'))
  ), prepared AS (
    SELECT DISTINCT ON (ref.role_id) ref.role_id,o.created_at AS started_at,coalesce(o.updated_at,o.created_at) AS prepared_at
    FROM public.talent_external_operations o
    CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(o.request->'role_refs')='array'
      THEN o.request->'role_refs' ELSE '[]'::jsonb END) ref(role_id)
    WHERE o.user_id=${owner} AND o.kind='browser_run' AND o.status='completed' AND o.request->>'mode'='prepare'
      AND ref.role_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ORDER BY ref.role_id,o.created_at DESC
  ), connected AS MATERIALIZED (
    -- A Harper-connected opportunity shown to them that they have neither decided on nor moved: Harper's proposal,
    -- or a company's request to meet them. Automatic follow-ups already sent count as its last change.
    SELECT r.id,r.role_id,cr.name AS role_name,cw.company_name,cw.company_workspace_id,r.recommended_at,
      coalesce(r.viewed_at,r.clicked_at) AS opened_at,(r.opportunity_type='intro_request') AS company_asked,
      f.followups,greatest(r.recommended_at,f.last_followup_at) AS last_change_at
    FROM public.talent_opportunity_recommendation r
    JOIN public.company_roles cr ON cr.role_id=r.role_id AND cr.source_type='internal'
    JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id
    CROSS JOIN LATERAL (SELECT count(*)::int AS followups,max(p.created_at) AS last_followup_at FROM public.talent_progress p
      WHERE p.recommendation_id=r.id AND p.kind IN ('internal_followup_sent','company_request_followup_sent')) f
    WHERE r.talent_id=${owner} AND r.dismissed_at IS NULL AND r.feedback IS NULL
      AND r.saved_stage IS NULL AND r.processed_stage IS NULL
      -- A company's request still waits on them only while it is awaiting their answer.
      AND NOT EXISTS(SELECT 1 FROM public.company_intro_candidates ic
        WHERE r.opportunity_type='intro_request' AND ic.recommendation_id=r.id AND ic.status<>'awaiting_talent')
      AND lower(btrim(coalesce(cr.status,''))) IN ('active','top_priority','paused')
      AND NOT coalesce(cr.is_expired,false) AND (cr.expires_at IS NULL OR cr.expires_at>${now})
      AND coalesce(lower(btrim(cr.information->>'testOnly')),'') NOT IN ('true','1','yes','on')
  ), stalls AS (
    SELECT 'interested_no_next_step' AS kind,a.id AS recommendation_id,a.role_id::text AS role_id,a.role_name,
      a.company_name,a.company_workspace_id,a.last_change_at,
      NULL::boolean AS company_asked,NULL::timestamptz AS recommended_at,NULL::timestamptz AS opened_at,NULL::int AS followups
    FROM activity a WHERE coalesce(a.saved_stage,'saved')='saved' AND NOT a.application_started AND NOT a.closed
      AND a.last_change_at<${now}-${days(STALL_AFTER_DAYS.interested_no_next_step)}
    UNION ALL
    SELECT 'applied_no_reply',a.id,a.role_id::text,a.role_name,a.company_name,a.company_workspace_id,a.last_change_at,
      NULL,NULL,NULL,NULL
    FROM activity a WHERE a.saved_stage='applied' AND NOT a.closed
      AND a.last_change_at<${now}-${days(STALL_AFTER_DAYS.applied_no_reply)}
    UNION ALL
    SELECT 'connected_no_answer',c.id,c.role_id::text,c.role_name,c.company_name,c.company_workspace_id,c.last_change_at,
      c.company_asked,c.recommended_at,c.opened_at,c.followups
    FROM connected c WHERE c.last_change_at<${now}-${days(STALL_AFTER_DAYS.connected_no_answer)}
    UNION ALL
    SELECT 'prepared_not_approved',rec.id,p.role_id,cr.name,cw.company_name,cw.company_workspace_id,p.prepared_at,
      NULL,NULL,NULL,NULL
    FROM prepared p
    JOIN public.company_roles cr ON cr.role_id=p.role_id::uuid
    JOIN public.company_workspace cw ON cw.company_workspace_id=cr.company_workspace_id
    LEFT JOIN LATERAL (SELECT r.id,r.saved_stage FROM public.talent_opportunity_recommendation r
      WHERE r.talent_id=${owner} AND r.role_id=cr.role_id ORDER BY r.created_at DESC LIMIT 1) rec ON true
    WHERE NOT ${expiredExternalRoleSql("cr")}
      AND coalesce(rec.saved_stage,'') NOT IN ('applied','connected','offer','closed','hidden')
      AND NOT EXISTS(SELECT 1 FROM public.talent_external_operations e WHERE e.user_id=${owner} AND e.kind='browser_run'
        AND e.request->>'mode'='execute' AND ${roleRefsContain("e", "p.role_id")} AND e.created_at>=p.started_at)
      AND p.prepared_at<${now}-${days(STALL_AFTER_DAYS.prepared_not_approved)}
  )
  SELECT jsonb_build_object(
    'setting',(SELECT to_jsonb(s) FROM setting s),
    'schedule',(SELECT to_jsonb(s) FROM schedule s),
    'since',(SELECT at FROM since),
    'windowStart',(SELECT at FROM window_start),
    'seenKeys',(SELECT to_jsonb(keys) FROM seen),
    'followChanges',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY coalesce(c.closed_at,c.opened_at) DESC,c.role_id),'[]'::jsonb)
      FROM (SELECT * FROM follow_changes ORDER BY coalesce(closed_at,opened_at) DESC,role_id LIMIT ${FACTS_SHOWN.followChanges}) c),
    'followChangeCount',(SELECT count(*) FROM follow_changes),
    'followWorkspaceIds',(SELECT coalesce(jsonb_agg(fw.company_workspace_id),'[]'::jsonb) FROM follow_workspaces fw),
    'closingSoon',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.expires_at,c.role_id),'[]'::jsonb) FROM closing_soon c),
    'stalls',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.last_change_at DESC,s.role_id),'[]'::jsonb) FROM stalls s
      WHERE s.last_change_at>${now}-${days(STALL_MAX_AGE_DAYS)})
  ) AS facts`;
}

const day = (value: unknown) => formatLlmDateTime(value).slice(0, 10);
const dated = (value: unknown, now: Date) => {
  const ago = formatLlmElapsed(value, now);
  return ago ? `${day(value)} (${ago})` : day(value);
};
const iso = (value: unknown) => {
  const time = Date.parse(String(value ?? ""));
  return Number.isFinite(time) ? new Date(time).toISOString() : String(value ?? "");
};
const more = (count: number, shown: number, what: string) =>
  count > shown ? [`${count - shown} more ${what} are not listed here.`] : [];

function roleLabel(row: Row) {
  return [row.role_name ?? row.name, row.company_name].filter(Boolean).join(" at ") || "a role";
}

function stalledStep(row: Row, now: Date): StalledStep {
  const kind = row.kind as StalledStep["kind"];
  const target = row.role_id ? `role:${row.role_id}` : `recommendation:${row.recommendation_id}`;
  const lastChangeAt = iso(row.last_change_at);
  // One ID is enough to act on: upsert_opportunities takes a role or a recommendation.
  const refs = row.role_id ? `role ${row.role_id}` : `recommendation ${row.recommendation_id}`;
  const since = dated(row.last_change_at, now);
  const fact = kind === "connected_no_answer"
    ? connectedNoAnswer(row, refs, now)
    : kind === "interested_no_next_step"
      ? `They showed interest in ${roleLabel(row)} (${refs}); nothing has moved since ${since}: no application started.`
      : kind === "prepared_not_approved"
        ? `Harper prepared an application for ${roleLabel(row)} (${refs}) on ${since}; it has not been approved or submitted.`
        : `They applied to ${roleLabel(row)} (${refs}); no reply or other change is recorded since ${since}.`;
  return { kind, target, lastChangeAt, key: `${kind}:${target}:${lastChangeAt}`, facts: [fact] };
}

/** Who is waiting decides what an answer does: a company that asked to meet them hears it; Harper's own
 * proposal reaches the company only when they accept the introduction. */
function connectedNoAnswer(row: Row, refs: string, now: Date) {
  const shown = dated(row.recommended_at ?? row.last_change_at, now);
  const followups = Number(row.followups) || 0;
  return [
    row.company_asked
      ? `${row.company_name || "A company"} asked to meet them about ${row.role_name || "a role"} (${refs}) on ${shown}; they haven't answered, and the company is waiting for their answer.`
      : `Harper proposed ${roleLabel(row)} (${refs}), a Harper-connected opportunity, on ${shown}; they haven't answered. The company hasn't been told about them; it hears of them only if they accept the introduction.`,
    row.opened_at ? `They opened it ${dated(row.opened_at, now)}.` : "No view of it is recorded.",
    followups ? `${followups} follow-up${followups === 1 ? "" : "s"} about it already went to them, the latest ${dated(row.last_change_at, now)}.` : "",
  ].filter(Boolean).join(" ");
}

function settingFacts(setting: Row | null, schedule: Row | null, everyDays: number | null, connections: boolean) {
  if (!setting) return ["Their settings could not be read."];
  const types = Array.isArray(setting.engagement_types) ? setting.engagement_types.filter(Boolean) : [];
  const blockedCompanies = Array.isArray(setting.blocked_companies) ? setting.blocked_companies.filter(Boolean) : [];
  return [
    `Job search: ${setting.status ?? "active"}.`,
    `Profile sharing with companies hiring through Harper: ${setting.profile_visibility ?? "exceptional_only"}.`,
    everyDays ? `This run comes every ${everyDays} days${schedule?.status && schedule.status !== "active" ? `; the reservation is ${schedule.status}` : ""}.` : "",
    types.length && !(connections && onlySignupKind(types)) ? `Kinds of work they are open to: ${types.join(", ")}.` : "",
    blockedCompanies.length ? `Companies they blocked: ${blockedCompanies.join(", ")}.` : "",
  ].filter(Boolean);
}

/**
 * Everything the periodic run starts from: candidates not yet recommended, what changed
 * at followed companies and in recommended postings since the last periodic run, stalled
 * next steps, where the last run stopped, and the settings. A source that cannot be
 * read says so; it is never reported as empty.
 */
export async function buildPeriodicRunInput(args: {
  admin: TalentAdminClient;
  userId: string;
  run: CareerBackgroundRun;
  scheduleId: string | null;
  now: Date;
}, deps: PeriodicInputDeps = DEPENDENCIES): Promise<PeriodicRunFacts> {
  const scheduleId = args.scheduleId ?? periodicSourceOf(args.run)?.sourceId ?? null;
  const [row] = await executeSql<{ facts: CoreFacts }>(args.admin,
    periodicFactsSql({ userId: args.userId, runId: args.run.id, scheduleId, now: args.now }), 1);
  const core = row?.facts;
  if (!core) throw new Error("Periodic run facts were not returned");
  const intervalDays = Number(core.schedule?.interval_days ?? periodicSourceOf(args.run)?.intervalDays);
  const everyDays = Number.isFinite(intervalDays) && intervalDays > 0 ? intervalDays : null;
  const blockedCompanies: string[] = Array.isArray(core.setting?.blocked_companies) ? core.setting.blocked_companies : [];
  const windowStart = Date.parse(core.windowStart);
  // New signals are read for the companies they follow and for those they saved or applied to.
  const savedCompanies = await savedCompanyWorkspaceIds(args.admin, args.userId);
  const connections = await connectionsOn(args.admin, args.userId).catch(() => false);
  const signalWorkspaceIds = [...new Set([...core.followWorkspaceIds, ...savedCompanies])];

  let candidateFacts: ReengagementCandidateFacts | null = null;
  const divided = async () => {
    const list = await deps.divided?.({ admin: args.admin, userId: args.userId, blockedCompanies, runId: args.run.id, now: args.now }, deps)
      .catch(error => { console.warn("[career] candidates not read by category", { runId: args.run.id, error: error instanceof Error ? error.message : String(error) }); return null; });
    if (list) candidateFacts = list.facts;
    return list?.text ?? "";
  };
  // Work beside a job is rare among indexed postings (recommendation doc 2.23), so what the collector found comes along.
  const foundReading: Promise<string> = connections && deps.found
    ? deps.found({ admin: args.admin, userId: args.userId }, { runId: args.run.id, limit: FOUND_NUMBERS.weighedByDefault, now: args.now }).catch(() => "")
    : Promise.resolve("");
  const [candidatesText, signals, previousConclusion, sharedFeed, recent, activity, linkedin] = await Promise.all([
    // The list marks once that its roles are hiring (matching/formatters.ts) and carries each employer's card.
    // Nobody waits on this run, so the top candidates' job sites are asked which postings have closed.
    divided().then(text => text || deps.candidates({ admin: args.admin, userId: args.userId, blockedCompanies,
      heading: "## Candidates not yet recommended (times: Asia/Seoul)", compact: true,
      onFacts: (facts) => { candidateFacts = facts; },
      ...(deps.closedPostings ? { findClosed: roles => deps.closedPostings!(args.admin, roles) } : {}),
      // Postings that went up since the candidates were scored: searched and scored as the run begins.
      ...(deps.recentPostings
        ? { recent: matchingId => deps.recentPostings!({ admin: args.admin, userId: args.userId, matchingId, backgroundRunId: args.run.id }) } : {}) }))
      .catch(() => "Saved search results could not be read for this run. Whether there are candidates is unknown; the opportunity tools can read current facts."),
    signalWorkspaceIds.length
      ? deps.signals(args.admin, signalWorkspaceIds, SIGNALS_PER_COMPANY).then(found => ({ found, failed: false }))
        .catch(() => ({ found: new Map() as Awaited<ReturnType<typeof readCompanySignals>>, failed: true }))
      : Promise.resolve({ found: new Map() as Awaited<ReturnType<typeof readCompanySignals>>, failed: false }),
    deps.conclusion(args.admin, { userId: args.userId, runId: args.run.id, scheduleId }),
    deps.feed(args.admin, { userId: args.userId, companyWorkspaceIds: signalWorkspaceIds, now: args.now }).catch(() => [] as string[]),
    readRecentRecommendations(args.admin, args.userId, args.now),
    readActivity(args.admin, args.userId, args.now),
    // A LinkedIn read that fails leaves the run as it was; it is tried again at the next run.
    deps.linkedin
      ? deps.linkedin({ admin: args.admin, userId: args.userId, runId: args.run.id, now: args.now }).catch(() => null)
      : Promise.resolve(null),
  ]);
  const recentRecommendations = recent;
  const foundWork = await foundReading;

  const followChanges = [
    ...core.followChanges.map(change => change.closed_at
      ? `Closed at ${change.company_name}: ${change.name} (role ${change.role_id}), ${dated(change.closed_at, args.now)}${change.recommended ? "; it was recommended to them" : ""}.`
      : `Opened at ${change.company_name}: ${change.name} (role ${change.role_id}), posted ${dated(change.posted_at ?? change.opened_at, args.now)}${change.recommended ? "; already recommended to them" : ""}${change.instruction ? `; when following they asked: "${String(change.instruction).replace(/\s+/g, " ").trim()}"` : ""}.`),
    ...more(Number(core.followChangeCount), core.followChanges.length, "role changes at followed companies"),
  ];
  const hiringSignals: string[] = [];
  let signalCount = 0;
  // Most signals carry a day without a time. A day counts when it is on or after the window's first day in
  // Seoul; comparing its midnight with the window's start would drop a signal dated the day of the last run.
  const windowDay = new Date(windowStart + 9 * 3_600_000).toISOString().slice(0, 10);
  const inWindow = (date: string) => /T\d/.test(date) ? Date.parse(date) > windowStart : date.slice(0, 10) >= windowDay;
  for (const company of signals.found.values())
    for (const item of company.items)
      if (item.date && inWindow(item.date)) {
        signalCount++;
        if (hiringSignals.length < FACTS_SHOWN.hiringSignals)
          hiringSignals.push(`${company.name || "A company they follow or saved"}: ${dated(item.date, args.now)} — ${item.content.replace(/\s+/g, " ").trim()}${item.url ? ` (${item.url})` : ""}`);
      }
  hiringSignals.push(...more(signalCount, hiringSignals.length, "hiring signals at companies they follow or saved"));
  if (signals.failed) hiringSignals.push("Hiring signals at companies they follow or saved could not be read; whether there are new ones is unknown.");
  // One short line each: what it is, when it closes, and whether they liked or only saved it.
  const closingSoon = (core.closingSoon ?? []).map(item => {
    const left = Math.max(0, Math.ceil((Date.parse(item.expires_at) - args.now.getTime()) / 86_400_000));
    return `${roleLabel(item)} (role ${item.role_id}): ${item.liked ? "liked" : "saved"}, closes ${day(item.expires_at)} (in ${left} day${left === 1 ? "" : "s"})`;
  });

  const seen = new Set(core.seenKeys ?? []);
  const steps = core.stalls.map(stall => ({ stall, step: stalledStep(stall, args.now) }));
  const fresh = steps.filter(({ step }) => !seen.has(step.key));
  const stalled = fresh.slice(0, FACTS_SHOWN.stalled).map(({ step }) => step);

  const named = [...new Set([...core.followChanges, ...fresh.slice(0, FACTS_SHOWN.stalled).map(({ stall }) => stall)]
    .map(item => item.company_workspace_id).filter((id): id is string => typeof id === "string" && Boolean(id)))];
  const cards = named.length
    ? await deps.cards(args.admin, named, { userId: args.userId }).catch(() => new Map<string, string>())
    : new Map<string, string>();
  const companyCards = [...cards.values()].filter(card => card && !candidatesText.includes(card));

  return {
    since: core.since ? iso(core.since) : null,
    candidates: candidatesText,
    candidateFacts,
    ...(foundWork ? { foundWork } : {}),
    followChanges,
    hiringSignals,
    closingSoon,
    stalled,
    unchangedStalledCount: steps.length - fresh.length,
    previousConclusion,
    settings: settingFacts(core.setting, core.schedule, everyDays, connections),
    everyDays,
    stalledNotShown: Math.max(0, fresh.length - stalled.length),
    companyCards,
    sharedFeed,
    recentRecommendations,
    activity,
    linkedin,
  };
}

/** Plain text of the facts for a runtime that takes them as context. The candidates and the
 * previous conclusion are left to callers that already add them. */
export function renderPeriodicRunFacts(facts: PeriodicRunFacts, options: { candidates?: boolean; previousConclusion?: boolean; mandate?: boolean } = {}) {
  const section = (title: string, lines: string[]) => lines.length ? [title, ...lines.map(line => `- ${line}`)].join("\n") : "";
  return [
    `## Harper's periodic run (times: ${PROMPT_TIME_ZONE})`,
    options.mandate === false ? "" : `This is Harper's default periodic run${facts.everyDays ? `, every ${facts.everyDays} days` : ""}; the person did not ask for it.`,
    facts.since ? `The last periodic run started ${formatLlmDateTime(facts.since)}; changes below are since then.` : "No earlier periodic run is recorded; changes below cover the last few days.",
    section("Their activity:", facts.activity ?? []),
    options.previousConclusion ? facts.previousConclusion : "",
    options.candidates ? facts.candidates : "",
    options.candidates ? facts.foundWork ?? "" : "",
    section("Recommended to them recently (newest first):", facts.recentRecommendations ?? []),
    section("Liked or saved, not applied, closing soon:", facts.closingSoon ?? []),
    section("Followed companies:", facts.followChanges),
    section("New hiring signals at companies they follow, saved or applied to:", facts.hiringSignals),
    section("Steps that have not moved:", facts.stalled.flatMap(step => step.facts)),
    facts.stalledNotShown ? `${facts.stalledNotShown} more steps that have not moved are not listed here.` : "",
    facts.unchangedStalledCount ? `${facts.unchangedStalledCount} steps that had not moved were already in an earlier periodic run and have not changed since.` : "",
    facts.companyCards.length ? ["Company cards:", ...facts.companyCards].join("\n") : "",
    section("Their settings:", facts.settings),
    facts.linkedin?.section ?? "",
    ...(facts.sharedFeed ?? []),
  ].filter(Boolean).join("\n\n");
}

/** How many pieces of found work the run starts from: each is a "### found/…" block of its section. */
const foundCount = (facts: PeriodicRunFacts) => (facts.foundWork?.match(/^### found\//gm) ?? []).length;

/** Work-bundle sections for a Harper input whose event already states the mandate
 * (events/builders.ts): the candidates, then the other facts and the previous conclusion. */
export function periodicWorkBundle(facts: PeriodicRunFacts): string[] {
  // What could reach the person sits together: the candidates, then the shared pool's items, then the run's other facts.
  const feed = facts.sharedFeed ?? [];
  // A count of what the run brings, so the pool's items are seen next to the candidates rather than after them.
  // Several places list their own counts (categoryCandidates.ts); the run's facts have them together.
  const first = /showing (\d+) of (\d+)/.exec(facts.candidates);
  const shown = first && facts.candidates.startsWith(DIVIDED_HEADING) && facts.candidateFacts
    ? ["", String(facts.candidateFacts.shown), String(facts.candidateFacts.remaining)] : first;
  const lines = feed.join("\n").split("\n").filter(line => line.startsWith("- ["));
  const kinds = (pattern: RegExp, label: string) => { const n = lines.filter(line => pattern.test(line)).length; return n ? `${n} ${label}` : ""; };
  const brought = [
    shown ? `${shown[1]} candidates not yet recommended (of ${shown[2]} evaluated)` : "",
    facts.candidateFacts?.recentShown ? `${facts.candidateFacts.recentShown} more roles posted in the last two weeks, scored as the run began` : "",
    foundCount(facts) ? `${foundCount(facts)} pieces of paid work from job boards that is not a full-time job` : "",
    lines.length ? `${lines.length} things worth passing on (${[kinds(/^- \[(event|signup)\]/, "events or sign-ups"), kinds(/^- \[company news\]/, "company news"),
      kinds(/^- \[industry news\]/, "industry news"), kinds(/^- \[host history\]/, "company event histories")].filter(Boolean).join(", ")})` : "",
    facts.stalled.length ? `${facts.stalled.length} steps that have not moved` : "",
  ].filter(Boolean);
  return [...(brought.length ? [`This run brings: ${brought.join("; ")}.`] : []), facts.candidates, ...(facts.foundWork ? [facts.foundWork] : []), ...(feed.length ? [feed.join("\n")] : []),
    renderPeriodicRunFacts({ ...facts, sharedFeed: [] }, { previousConclusion: true, mandate: false })];
}

/** Remembers which stalled steps this run was shown, so the next periodic run counts an
 * unchanged one instead of raising it again. Only completed runs are read back. Also keeps what the
 * candidate list held when the run first started (/ops/metrics/periodic-contact reads it). */
export async function recordPeriodicCoverage(
  admin: TalentAdminClient,
  runId: string,
  keys: string[],
  candidates: ReengagementCandidateFacts | null = null,
  /** When this run read their LinkedIn (linkedinRecheck.ts); the next read waits on it. */
  linkedinReadAt: string | null = null
): Promise<void> {
  const db = admin as any;
  for (let attempt = 0; attempt < 3; attempt++) {
    const read = await db.from("opportunity_discovery_run").select("coverage").eq("id", runId).maybeSingle();
    if (read.error) throw new Error(read.error.message);
    if (!read.data) return;
    const coverage: Row | null = read.data.coverage ?? null;
    const previous: Row = coverage?.periodic ?? {};
    const earlier: string[] = Array.isArray(previous.stallKeys) ? previous.stallKeys : [];
    const stallKeys = [...new Set([...earlier, ...keys])];
    const keptCandidates = previous.candidates ?? candidates ?? undefined;
    const keptLinkedinReadAt = previous.linkedinReadAt ?? linkedinReadAt ?? undefined;
    if (previous.builtAt && stallKeys.length === earlier.length && keptCandidates === previous.candidates
      && keptLinkedinReadAt === previous.linkedinReadAt) return;
    const next = {
      ...(coverage ?? {}),
      periodic: {
        builtAt: previous.builtAt ?? new Date().toISOString(),
        stallKeys,
        ...(keptCandidates ? { candidates: keptCandidates } : {}),
        ...(keptLinkedinReadAt ? { linkedinReadAt: keptLinkedinReadAt } : {}),
      },
    };
    // Compare-and-set on the whole coverage: other writers merge their own keys into it.
    let update = db.from("opportunity_discovery_run").update({ coverage: next }).eq("id", runId);
    update = coverage === null ? update.is("coverage", null) : update.contains("coverage", coverage).containedBy("coverage", coverage);
    const written = await update.select("id");
    if (written.error) throw new Error(written.error.message);
    if (written.data?.length) return;
  }
  throw new Error("Periodic run coverage changed concurrently");
}
