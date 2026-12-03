import { flattenRpcRows } from "@/lib/talentOnboarding/jobPostingRecommendations";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOARD_ROW_LIMIT = 800;
const DEPENDENCY_CAP = 1_000;

function uuidArray(values: readonly string[]) {
  for (const value of values) {
    if (!UUID.test(value)) throw new Error("Board bundle ids must be UUIDs");
  }
  return `ARRAY[${values.map((value) => `'${value}'::uuid`).join(",")}]::uuid[]`;
}

export type OrgBoardBundle = {
  customStages: any[];
  recommendations: any[];
  intros: any[];
  talents: any[];
  tags: any[];
  connectedRecommendationIds: string[];
  connectedComplete: boolean;
  deliveryFacts: Array<{
    talent_id: string;
    role_id: string;
    available_in_app_at: string;
    email_sent_at: string | null;
  }>;
  /** Present when `detail` was asked: the rows the board's fit, meeting and closure readers use. */
  detail?: OrgBoardBundleDetail;
};

export type OrgBoardBundleDetail = {
  currentRoles: any[];
  fits: any[];
  presentations: any[];
  introductions: any[];
  companyIntros: any[];
  sessions: Array<{ role_id: string; criterion_evaluations: Record<string, any> | null }>;
  meetings: any[];
  closures: Array<{ recommendation_id: string | null; created_at: string }>;
};

/**
 * The board's reads after authorization, in one database round trip: custom stages,
 * recommendations, introductions, the candidates and their stage tags, connected
 * records and delivery facts. Each part keeps the filters, order and limits of the
 * separate reads it replaces; the board still computes stages from these rows.
 * Called only after the workspace and Role access checks.
 */
// Each part keeps the order of the reader it feeds: the first row per candidate and
// Role wins there, so the order decides which evaluation or meeting is shown.
const DETAIL_SQL = (workspaceId: string) => `,
  'detail', json_build_object(
    'currentRoles', (select coalesce(json_agg(c), '[]') from (
      select role_id, criteria, updated_at from public.company_internal_roles
      where role_id in (select role_id from pairs)) c),
    'fits', (select coalesce(json_agg(f), '[]') from (
      select id, opportunity_id, talent_id, score, company_criteria_evaluations, last_evaluated_at, created_at, expires_at
      from public.company_readable_role_fit_v1
      where company_workspace_id = ${workspaceId} and (opportunity_id, talent_id) in (select role_id, talent_id from pairs)
      order by last_evaluated_at desc nulls last, created_at desc nulls last, id desc) f),
    'presentations', (select coalesce(json_agg(m), '[]') from (
      select talent_id, opportunity_id, criteria_evaluations, reviewed_at from public.talent_opportunity_matching_review
      where (opportunity_id, talent_id) in (select role_id, talent_id from pairs) and presentation_fingerprint is not null
      order by reviewed_at desc) m),
    'introductions', (select coalesce(json_agg(p), '[]') from (
      select talent_id, role_id, metadata, created_at from public.talent_progress
      where (role_id, talent_id) in (select role_id, talent_id from pairs)
        and kind = 'intro_to_company' and open_to_company = true and metadata->'companyPresentation' is not null
      order by created_at desc) p),
    'companyIntros', (select coalesce(json_agg(i), '[]') from (
      select talent_id, role_id, presentation, created_at from public.company_intro_candidates
      where (role_id, talent_id) in (select role_id, talent_id from pairs)
        and talent_fingerprint = 'role-start-v1' and presentation->'criteriaEvaluations' is not null
      order by created_at desc) i),
    'sessions', (select coalesce(json_agg(s), '[]') from (
      select role_id, criterion_evaluations from public.company_role_start_sessions
      where role_id in (select role_id from pairs)) s),
    'meetings', (select coalesce(json_agg(m), '[]') from (
      select recommendation_id, title, confirmed_start_at, confirmed_end_at from public.meeting_schedules
      where company_workspace_id = ${workspaceId} and recommendation_id in (select id from recs)
        and status = 'confirmed' and confirmed_start_at >= now()
      order by confirmed_start_at) m),
    'closures', (select coalesce(json_agg(c), '[]') from (
      select recommendation_id, created_at from public.talent_progress
      where kind = 'internal_process_stopped_notified'
        and recommendation_id in (select id from recs where lower(btrim(coalesce(saved_stage, ''))) = 'closed')
      order by created_at desc) c)
  )`;

export async function readOrgBoardBundle(args: {
  admin: { rpc: (...args: any[]) => any };
  workspaceId: string;
  roleIds: string[];
  /** null: the newest board page. An array: only these stored recommendations. */
  recommendationIds: string[] | null;
  /** Also the fit, meeting and closure rows of these candidates (a page, not the whole board). */
  detail?: boolean;
}): Promise<OrgBoardBundle> {
  const roles = uuidArray(args.roleIds);
  if (!UUID.test(args.workspaceId)) throw new Error("Board bundle ids must be UUIDs");
  const workspaceId = `'${args.workspaceId}'::uuid`;
  const recommendationFilter = args.recommendationIds
    ? `and id = any(${uuidArray(args.recommendationIds)})`
    : "";
  const connectedFilter = args.recommendationIds
    ? `recommendation_id in (select id from recs)`
    : `role_id = any(${roles})`;
  const sql = `
with
recs as (
  select id, talent_id, role_id, fit_summary, fit_reasons, feedback, saved_stage, recommended_at, created_at, updated_at
  from public.talent_effective_opportunity_recommendations_v1
  where role_id = any(${roles}) ${recommendationFilter}
  order by recommended_at desc limit ${BOARD_ROW_LIMIT}
),
intros as (
  select id, talent_id, role_id, selection_reason, presentation, status, close_reason, talent_decision_at, recommendation_id,
    requested_at, company_appeal, next_stage_id, candidate_sent_at, selected_at, created_at, updated_at, role_fingerprint
  from public.company_intro_candidates
  where company_workspace_id = ${workspaceId} and role_id = any(${roles})
    and status in ('ready','awaiting_talent','connecting','closed','passed')
    and (close_reason is null or close_reason <> 'route_replaced')
  order by selected_at desc limit ${BOARD_ROW_LIMIT}
),
talent_ids as (select talent_id from recs union select talent_id from intros),
pairs as (select role_id, talent_id from recs union select role_id, talent_id from intros),
connected as (
  select recommendation_id from public.talent_progress
  where kind = 'org_stage_change' and ${connectedFilter}
    and metadata @> '{"stage":"connected"}' and recommendation_id is not null
  limit ${DEPENDENCY_CAP}
)
select json_build_object(
  'customStages', (select coalesce(json_agg(s), '[]') from (
    select id, role_id, label, sort_order, meeting_purpose, meeting_duration_minutes, meeting_candidate_message
    from public.ops_matching_role_stages where role_id = any(${roles})
    order by sort_order limit ${DEPENDENCY_CAP}) s),
  'recommendations', (select coalesce(json_agg(r), '[]') from recs r),
  'intros', (select coalesce(json_agg(i), '[]') from intros i),
  'talents', (select coalesce(json_agg(u), '[]') from (
    select user_id, email, name, profile_picture, headline, location, current_location from public.talent_users
    where user_id in (select talent_id from talent_ids) and deleted_at is null) u),
  'tags', (select coalesce(json_agg(t), '[]') from (
    select id, talent_id, opportunity_id, tag, created_at, updated_at from public.talent_opportunity_tag
    where opportunity_id = any(${roles}) and talent_id in (select talent_id from talent_ids)
    order by updated_at desc, id desc) t),
  'connectedRecommendationIds', (select coalesce(json_agg(c.recommendation_id), '[]') from connected c),
  'deliveryFacts', (select coalesce(json_agg(d), '[]') from public.read_company_candidate_delivery_v1(
    ${workspaceId}, ${roles}, array(select distinct talent_id from intros)) d)${args.detail ? DETAIL_SQL(workspaceId) : ""}
) as bundle`;
  const { data, error } = await args.admin.rpc("set_timeout_and_execute_raw_sql", {
    sql_query: sql,
    limit_num: 1,
    offset_num: 0,
    page_idx: 0,
  });
  if (error) throw new Error(error.message);
  const row = flattenRpcRows(data)[0] as { bundle?: unknown } | undefined;
  const bundle = (typeof row?.bundle === "string" ? JSON.parse(row.bundle) : row?.bundle) as
    | Omit<OrgBoardBundle, "connectedComplete">
    | undefined;
  if (!bundle || !Array.isArray(bundle.recommendations)) {
    throw new Error("Board bundle returned no rows");
  }
  return {
    ...bundle,
    connectedComplete: bundle.connectedRecommendationIds.length < DEPENDENCY_CAP,
  };
}
