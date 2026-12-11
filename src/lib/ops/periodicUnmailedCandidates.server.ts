import "server-only";

import { INITIAL_CANDIDATES, type ReengagementCandidateFacts } from "@/lib/career/reengagementOpportunities";
import { rankingScoreSql } from "@/lib/career/matching/externalEvaluationResults";
import { FIT_RANKING_WEIGHTS, LEGACY_FIT_RANKING_WEIGHTS } from "@/lib/externalRecommendationsV2/contract";
import { expiredExternalRoleSql } from "@/lib/externalRecommendationsV2/roleSql";
import { countryFromLocation } from "@/lib/ops/locationTimeZone";
import { INCLUDED_USERS_SQL, SEARCH_LOG_TYPE } from "@/lib/ops/periodicMailMetrics.server";
import { PERIODIC_MAIL_UNKNOWN_COUNTRY } from "@/lib/ops/periodicMailMetrics";
import {
  PERIODIC_UNMAILED_WINDOW_HOURS,
  type PeriodicUnmailedCandidatePerson,
  type PeriodicUnmailedCandidatesResponse,
} from "@/lib/ops/periodicUnmailedCandidates";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";

const HOUR_MS = 60 * 60 * 1_000;
/** 한 쿼리가 다시 만드는 실행 수. 한 사람의 평가가 수백~수천 개라 나눠 읽는다(쿼리당 90초 제한). */
const RUNS_PER_QUERY = 50;
/** 동시에 돌리는 쿼리 수(readOnly 연결 6개 중). */
const PARALLEL_QUERIES = 4;
/**
 * 한 번의 집계가 다시 만드는 데 쓰는 시간. 1,250명을 처음 다시 만들면 5분쯤 걸려 route의 300초를 넘으므로,
 * 이 시간 안에 만든 것만 저장하고 나머지는 다음 집계가 이어서 만든다(끝난 실행은 다시 만들어도 같으니 재사용한다).
 */
const REBUILD_BUDGET_MS = 200_000;

/**
 * The fit a candidate shows Harper (formatters.ts weightedFit → contract.ts rankScore) from `f`, the assessment's fit
 * object: null unless every dimension is a number; far lower when a stated constraint fails.
 */
export function fitSql(f: string) {
  const n = (key: string) => `(${f}->>'${key}')::numeric`;
  const isNumber = (key: string) => `jsonb_typeof(${f}->'${key}') = 'number'`;
  const base = `(case when ${f} ? 'roleFit'
      then ${LEGACY_FIT_RANKING_WEIGHTS.mutualFit} * ${n("mutualFit")} + ${LEGACY_FIT_RANKING_WEIGHTS.roleFit} * ${n("roleFit")}
      else ${FIT_RANKING_WEIGHTS.mutualFit} * ${n("mutualFit")} end
    + ${FIT_RANKING_WEIGHTS.candidateInterest} * ${n("candidateInterest")}
    + ${FIT_RANKING_WEIGHTS.companyInterest} * ${n("companyInterest")})`;
  return `case when ${["mutualFit", "candidateInterest", "companyInterest", "constraintPass"].map(isNumber).join(" and ")}
      and (not (${f} ? 'roleFit') or ${isNumber("roleFit")})
    then trunc((${base} * case when ${n("constraintPass")} <= 50 then 0.2 * power(${n("constraintPass")} / 50, 2) else 1 end) * 10) / 10
    end`;
}

/**
 * $1·$2: 실행이 만들어진 기간 [시작, 끝). $3: 제외할 이메일 조각.
 * 기본 정기 실행(career_check_in) 중 끝까지 돌았고(completed) 메일을 보내지 않은 실행, 한 사람에 가장 최근 것 하나.
 */
const TARGETS_SQL = `
with
included as materialized (${INCLUDED_USERS_SQL}),
mailed as materialized (
  select m.metadata ->> 'discoveryRunId' as run_id
  from public.career_email_messages m
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.created_at >= $1::timestamptz
),
runs as materialized (
  select r.id, r.talent_id, r.created_at, coalesce(r.started_at, r.created_at) as started_at, r.completed_at,
    coalesce(nullif(btrim(u.current_location), ''), nullif(btrim(u.location), ''), '') as location,
    r.coverage -> 'periodic' -> 'candidates' as recorded
  from public.opportunity_discovery_run r
  join included on included.user_id = r.talent_id
  join public.talent_users u on u.user_id = r.talent_id
  where r.trigger = 'career_schedule_due' and r.status = 'completed'
    and r.created_at >= $1::timestamptz and r.created_at < $2::timestamptz
    and r.trigger_payload -> 'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]'
    and r.id::text not in (select run_id from mailed where run_id is not null)
)
select distinct on (runs.talent_id) runs.id, runs.location, runs.recorded,
  exists (
    select 1 from public.logs l
    where l.type = '${SEARCH_LOG_TYPE}' and l.user_id = runs.talent_id
      and l.created_at >= runs.started_at and l.created_at <= coalesce(runs.completed_at, now())
  ) as searched
from runs
order by runs.talent_id, runs.created_at desc`;

/**
 * $1: 실행 ID들. 실행 시작 시각 기준으로 정기 실행 입력의 후보 목록(readCareerReengagementOpportunities →
 * readExternalEvaluationResults의 recommendationCandidates 경로)을 다시 만든다: 그때 가장 최근 검색 조건의 검색들이
 * 평가한 것 중 공고별 최신 평가, 지원할 수 있는 공고(외부·비공개 회사·차단 회사·테스트 제외), 마감되지 않았고 그때까지
 * 추천하지 않은 것. 마감 여부·차단 회사·검색 조건 보관은 지금 값으로 본다.
 */
export const CANDIDATES_SQL = `
with
targets as materialized (
  select r.id, r.talent_id, coalesce(r.started_at, r.created_at) as started_at
  from public.opportunity_discovery_run r
  where r.id = any($1::uuid[])
),
matched as materialized (
  select t.*, (
    select r.matching_id from public.external_recommendation_runs r
    join public.talent_matchings m on m.id = r.matching_id and m.talent_id = t.talent_id and m.archived_at is null
    where r.talent_id = t.talent_id and r.created_at < t.started_at
    order by r.created_at desc, r.id desc limit 1
  ) as matching_id
  from targets t
),
referenced as materialized (
  select distinct mt.id as run_id, mt.talent_id, mt.started_at, linked.id
  from matched mt
  join public.external_recommendation_runs r
    on r.talent_id = mt.talent_id and r.variant = 'career_agent'
    and r.matching_id = mt.matching_id and r.created_at < mt.started_at
  cross join lateral unnest(r.evaluation_ids) as linked(id)
),
prior_roles as materialized (
  select p.talent_id, p.role_id, min(p.created_at) as at
  from public.talent_opportunity_recommendation p
  where p.talent_id in (select talent_id from targets) and p.role_id is not null
  group by p.talent_id, p.role_id
),
prior_companies as materialized (
  select p.talent_id, p.company_workspace_id, min(p.created_at) as at
  from public.talent_opportunity_recommendation p
  where p.talent_id in (select talent_id from targets) and p.company_workspace_id is not null
  group by p.talent_id, p.company_workspace_id
),
scoped as materialized (
  select ref.run_id, e.id,
    ${rankingScoreSql} as score,
    ${fitSql("coalesce(e.assessment -> 'fit', e.assessment)")} as fit,
    row_number() over (
      partition by ref.run_id, coalesce(e.role_id, e.company_workspace_id) order by e.evaluated_at desc, e.id desc
    ) as revision,
    coalesce(${expiredExternalRoleSql("role")}, false) as expired,
    (pr.role_id is not null or pc.company_workspace_id is not null) as recommended
  from referenced ref
  join public.talent_external_evaluations e
    on e.id = ref.id and e.talent_id = ref.talent_id and e.evaluated_at < ref.started_at
  left join public.company_roles role on role.role_id = e.role_id
  left join public.company_workspace cw on cw.company_workspace_id = role.company_workspace_id
  left join public.company_db cd on cd.id = cw.company_db_id
  left join prior_roles pr on pr.talent_id = ref.talent_id and pr.role_id = e.role_id and pr.at < ref.started_at
  left join prior_companies pc
    on pc.talent_id = ref.talent_id and pc.company_workspace_id = e.company_workspace_id and pc.at < ref.started_at
  where e.role_id is null or (
    role.role_id is not null
    and role.source_type = 'external'
    and coalesce(role.source_provider, '') <> 'user_submitted'
    and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true'
    and not exists (
      select 1 from public.company_workspace pw
      where pw.company_workspace_id = role.company_workspace_id
        and pw.private_to_talent_id is not null and pw.private_to_talent_id <> ref.talent_id
    )
    and not exists (
      select 1 from public.talent_setting s
      cross join lateral unnest(coalesce(s.blocked_companies, '{}'::text[])) as blocked(name)
      where s.user_id = ref.talent_id and btrim(blocked.name) <> ''
        and (coalesce(cw.company_name, '') ilike '%' || btrim(blocked.name) || '%'
          or coalesce(cd.name, '') ilike '%' || btrim(blocked.name) || '%')
    )
  )
),
visible as materialized (
  select run_id, fit, row_number() over (partition by run_id order by score desc nulls last, id) as position
  from scoped where revision = 1 and not expired and not recommended
)
select mt.id::text as run_id, mt.matching_id is not null as matched,
  (select count(*)::int from visible v where v.run_id = mt.id) as remaining,
  (select max(v.fit)::float8 from visible v where v.run_id = mt.id and v.position <= ${INITIAL_CANDIDATES}) as top_fit,
  -- The fits of the candidates the run's input listed, in their order (periodicProblems.server.ts counts strong ones).
  coalesce((select array_agg(v.fit::float8 order by v.position) from visible v
    where v.run_id = mt.id and v.position <= ${INITIAL_CANDIDATES}), '{}') as fits
from matched mt`;

type TargetRow = { id: string; location: string; recorded: ReengagementCandidateFacts | null; searched: boolean };
export type CandidateRow = { fits: Array<number | null>; matched: boolean; remaining: number; run_id: string; top_fit: number | null };

/** 직전 집계에서 다시 만든 실행(실행 ID별). 모양이 다른 옛 값은 버린다. */
function previousRebuilt(previous: unknown) {
  const people = (previous as { people?: unknown } | null)?.people;
  const byRun = new Map<string, PeriodicUnmailedCandidatePerson>();
  if (!Array.isArray(people)) return byRun;
  for (const person of people as Partial<PeriodicUnmailedCandidatePerson>[])
    if (person?.rebuilt === true && typeof person.runId === "string" && typeof person.shown === "number")
      byRun.set(person.runId, person as PeriodicUnmailedCandidatePerson);
  return byRun;
}

export async function fetchPeriodicUnmailedCandidates(args: {
  excludedEmails?: string[];
  /** 같은 화면의 직전 집계 값. */
  previous?: unknown;
}): Promise<PeriodicUnmailedCandidatesResponse> {
  const startedMs = Date.now();
  const excludedEmails = Array.from(
    new Set(
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const to = new Date();
  const from = new Date(to.getTime() - PERIODIC_UNMAILED_WINDOW_HOURS * HOUR_MS);
  const targets = await readOnly<TargetRow>(TARGETS_SQL, [from.toISOString(), to.toISOString(), excludedEmails]);

  // Runs since the periodic run kept its list (recordPeriodicCoverage) are read as kept; older ones are rebuilt,
  // or taken from the last snapshot when it already rebuilt them.
  const reused = previousRebuilt(args.previous);
  const missing = targets.filter((target) => !target.recorded && !reused.has(target.id));
  const chunks: TargetRow[][] = [];
  for (let i = 0; i < missing.length; i += RUNS_PER_QUERY) chunks.push(missing.slice(i, i + RUNS_PER_QUERY));
  const candidates = new Map<string, CandidateRow>();
  for (let i = 0; i < chunks.length; i += PARALLEL_QUERIES) {
    if (Date.now() - startedMs > REBUILD_BUDGET_MS) break;
    const results = await Promise.all(
      chunks.slice(i, i + PARALLEL_QUERIES).map((chunk) => readOnly<CandidateRow>(CANDIDATES_SQL, [chunk.map((row) => row.id)]))
    );
    for (const row of results.flat()) candidates.set(row.run_id, row);
  }

  const people: PeriodicUnmailedCandidatePerson[] = [];
  let rebuildPending = 0;
  for (const target of targets) {
    const country = countryFromLocation(target.location) ?? PERIODIC_MAIL_UNKNOWN_COUNTRY;
    const person = personOf(target, country, reused.get(target.id), candidates.get(target.id));
    if (person) people.push(person);
    else rebuildPending += 1;
  }
  return {
    defaultCandidates: INITIAL_CANDIDATES,
    people,
    rebuildPending,
    window: { from: from.toISOString(), to: to.toISOString() },
  };
}

function personOf(
  target: TargetRow,
  country: string,
  reused: PeriodicUnmailedCandidatePerson | undefined,
  row: CandidateRow | undefined
): PeriodicUnmailedCandidatePerson | null {
  if (target.recorded)
    return {
      country,
      matched: target.recorded.source === "matching",
      rebuilt: false,
      remaining: target.recorded.remaining,
      runId: target.id,
      searched: target.searched,
      shown: target.recorded.shown,
      topFit: target.recorded.topFit,
    };
  if (reused) return { ...reused, country, searched: target.searched };
  if (!row) return null;
  return {
    country,
    matched: row.matched,
    rebuilt: true,
    remaining: row.remaining,
    runId: target.id,
    searched: target.searched,
    shown: Math.min(row.remaining, INITIAL_CANDIDATES),
    topFit: row.top_fit,
  };
}
