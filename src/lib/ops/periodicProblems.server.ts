import "server-only";

import { countryFromLocation } from "@/lib/ops/locationTimeZone";
import { CHAT_MESSAGE_TYPES, EMAIL_UNSUBSCRIBE_PAUSE_SQL, INCLUDED_USERS_SQL } from "@/lib/ops/periodicMailMetrics.server";
import { PERIODIC_MAIL_UNKNOWN_COUNTRY } from "@/lib/ops/periodicMailMetrics";
import {
  PERIODIC_PROBLEM_ACTIVE_DAYS,
  PERIODIC_PROBLEM_CASE_LIMIT,
  PERIODIC_PROBLEM_EARLY_DAYS,
  PERIODIC_PROBLEM_FIRST_WEEK_DAYS,
  PERIODIC_PROBLEM_KEYS,
  PERIODIC_PROBLEM_LIKE_DAYS,
  PERIODIC_PROBLEM_STRONG_COUNT,
  PERIODIC_PROBLEM_STRONG_FIT,
  type PeriodicProblem,
  type PeriodicProblemCase,
  type PeriodicProblemKey,
  type PeriodicProblemsResponse,
} from "@/lib/ops/periodicProblems";
import { CANDIDATES_SQL, type CandidateRow } from "@/lib/ops/periodicUnmailedCandidates.server";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import { listTestTalentAccountEmails } from "@/lib/testAccounts";

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
/** 기간 앞의 실행·메일·주기 변경도 읽는다: 직전 실행, 직전 정기 메일, 바꾸기 전 주기를 알아야 해서. */
const LOOKBACK_DAYS = 30;
/** 후보 목록을 다시 만드는 단위와 시간(periodicUnmailedCandidates.server.ts와 같은 이유). */
const RUNS_PER_QUERY = 50;
const PARALLEL_QUERIES = 4;
const REBUILD_BUDGET_MS = 200_000;

/** 사람이 직접 무언가 한 기록: Harper 채팅, 메일 답장, 추천 반응, 방문(/ops 리텐션과 같은 정의). */
function actedBetween(user: string, from: string, to: string) {
  return `(
    exists (select 1 from public.talent_messages t where t.user_id = ${user} and t.role = 'user'
      and coalesce(t.message_type, 'chat') in (${CHAT_MESSAGE_TYPES}) and t.created_at between ${from} and ${to})
    or exists (select 1 from public.career_email_messages e where e.talent_id = ${user} and e.direction = 'inbound'
      and e.mail_type = 'inbound_reply' and e.occurred_at between ${from} and ${to})
    or exists (select 1 from public.talent_opportunity_recommendation o where o.talent_id = ${user}
      and o.feedback_at between ${from} and ${to})
    or exists (select 1 from public.logs l where l.user_id = ${user} and l.created_at between ${from} and ${to}
      and (l.type = 'login_completed' or left(coalesce(l.type, ''), 7) = 'career_')
      and left(coalesce(l.type, ''), 16) <> 'career_tool_call' and coalesce(l.type, '') <> 'career_provider_usage')
  )`;
}

/**
 * $1·$2: 기간 [시작, 끝). $3: 제외할 이메일 조각. 문제 하나에 해당한 실행(또는 주기 변경) 하나가 한 줄이다.
 * 정기 실행은 예약 키 career_check_in이 사건에 들어 있는 career_schedule_due 실행이고, 취소된 실행은 뺀다.
 * 메일은 그 실행이 보낸 career_agent 메일(metadata.discoveryRunId)이다. 가입 고정 메일도 실행 ID로 남아 보낸 것으로 센다.
 * strong_target은 가입 초기 메일 없이 끝난 실행 전부이고, 좋은 후보가 있었는지는 후보 목록을 다시 만들어 정한다.
 */
const PROBLEMS_SQL = `
with
included as materialized (${INCLUDED_USERS_SQL}),
people as materialized (
  select u.user_id, u.created_at as signed_up_at, coalesce(u.name, '') as name,
    coalesce(nullif(btrim(u.current_location), ''), nullif(btrim(u.location), ''), '') as location,
    unsubscribe.at as unsubscribed_at
  from public.talent_users u join included using (user_id)
  -- 지금 정기 실행이 수신 거부 링크로 멈춰 있으면 그 시각.
  left join lateral (
    select o.created_at as at
    from public.talent_agent_schedules p
    join public.talent_external_operations o on o.id = p.last_operation_id
    where p.talent_id = u.user_id and p.schedule_key = 'career_check_in' and p.status in ('paused', 'cancelled')
      and ${EMAIL_UNSUBSCRIBE_PAUSE_SQL}
  ) unsubscribe on true
),
runs as materialized (
  select r.id, r.talent_id, r.status, r.created_at, coalesce(r.started_at, r.created_at) as started_at,
    coalesce(r.completed_at, now()) as ended_at, p.name, p.location, p.unsubscribed_at,
    floor(extract(epoch from r.created_at - p.signed_up_at) / 86400)::int as day,
    r.created_at >= $1::timestamptz as in_period,
    nullif(btrim(case jsonb_typeof(r.coverage -> 'conclusion')
      when 'object' then r.coverage -> 'conclusion' ->> 'text'
      when 'string' then r.coverage ->> 'conclusion' end), '') as conclusion,
    (select (e ->> 'intervalDays')::numeric from jsonb_array_elements(r.trigger_payload -> 'sourceEvents') e
      where e ->> 'scheduleKey' = 'career_check_in' limit 1) as interval_days
  from public.opportunity_discovery_run r
  join people p on p.user_id = r.talent_id
  where r.trigger = 'career_schedule_due' and r.status <> 'cancelled'
    and r.created_at >= $1::timestamptz - interval '${LOOKBACK_DAYS} days' and r.created_at < $2::timestamptz
    and r.trigger_payload -> 'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]'
),
mailed as materialized (
  select m.metadata ->> 'discoveryRunId' as run_id, min(m.occurred_at) as at
  from public.career_email_messages m
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.created_at >= $1::timestamptz - interval '${LOOKBACK_DAYS} days' and m.metadata ? 'discoveryRunId'
  group by 1
),
flags as materialized (
  select r.*, m.at as mailed_at,
    lag(m.at is not null) over w as prev_mailed, lag(r.status) over w as prev_status
  from runs r left join mailed m on m.run_id = r.id::text
  window w as (partition by r.talent_id order by r.created_at)
),
-- 메일을 끈 사람에게 안 보낸 것은 맞는 일이라 뺀다(수신 거부 링크로 정기 실행이 멈춘 사람).
unsent as materialized (
  select * from flags
  where in_period and status = 'completed' and mailed_at is null
    and (unsubscribed_at is null or unsubscribed_at > created_at)
),
failed_sends as materialized (
  select distinct u.id
  from unsent u
  join (
    select l.user_id, l.created_at from public.logs l
    where l.created_at >= $1::timestamptz and l.type = 'career_tool_call_failed:deliver_career_email'
  ) l on l.user_id = u.talent_id and l.created_at >= u.started_at and l.created_at <= u.ended_at
),
liked as materialized (
  select distinct u.id
  from unsent u
  join (
    select o.talent_id, o.feedback_at from public.talent_opportunity_recommendation o
    where o.feedback = 'like' and o.feedback_at >= $1::timestamptz - interval '${PERIODIC_PROBLEM_LIKE_DAYS} days'
  ) o on o.talent_id = u.talent_id
    and o.feedback_at >= u.created_at - interval '${PERIODIC_PROBLEM_LIKE_DAYS} days' and o.feedback_at < u.created_at
),
mutations as materialized (
  select o.user_id, o.created_at, p.name, p.location, p.signed_up_at,
    (o.request ->> 'interval_days')::numeric as to_days,
    lag((o.request ->> 'interval_days')::numeric) over (
      partition by o.request ->> 'schedule_id' order by o.created_at) as prev_days,
    o.request ->> 'actor' = 'career_agent' and o.request ->> 'source_message_id' is null as by_harper,
    nullif(o.request ->> 'background_run_id', '') as run_id,
    nullif(btrim(o.request ->> 'reason'), '') as reason
  from public.talent_external_operations o
  join people p on p.user_id = o.user_id
  join public.talent_agent_schedules sc
    on sc.id = (o.request ->> 'schedule_id')::uuid and sc.schedule_key = 'career_check_in'
  where o.kind = 'career_schedule_mutation' and o.status = 'completed'
    and o.request ->> 'interval_days' is not null
    and coalesce(o.request ->> 'execution_environment', 'production') = 'production'
    and o.created_at >= $1::timestamptz - interval '${LOOKBACK_DAYS} days' and o.created_at < $2::timestamptz
),
-- 바꾸기 전 주기는 같은 예약의 직전 변경, 없으면 직전 정기 실행의 주기. 이유가 없으면 바꾼 정기 실행의 마지막 글을 쓴다.
changes as materialized (
  select m.user_id, m.created_at, m.name, m.location, m.signed_up_at, m.to_days,
    coalesce(m.prev_days, (
      select r.interval_days from runs r
      where r.talent_id = m.user_id and r.created_at <= m.created_at
      order by r.created_at desc limit 1
    )) as from_days,
    coalesce(m.run_id, run.id::text) as run_id,
    left(coalesce(m.reason, run.conclusion), 1200) as reason
  from mutations m
  left join lateral (
    select r.id, r.conclusion from runs r
    where r.talent_id = m.user_id
      and (r.id::text = m.run_id
        or (m.run_id is null and m.created_at >= r.created_at and m.created_at <= r.ended_at + interval '1 minute'))
    order by r.created_at desc limit 1
  ) run on true
  where m.by_harper and m.created_at >= $1::timestamptz
)
select 'strong_target' as key, id::text as run_id, talent_id::text as user_id, name, location, created_at as at, day,
  null::numeric as from_days, null::numeric as to_days, null as reason
from unsent where day between 0 and ${PERIODIC_PROBLEM_EARLY_DAYS - 1}
union all
select 'first_week_unsent', id::text, talent_id::text, name, location, created_at, day, null, null, null
from unsent where day between 0 and ${PERIODIC_PROBLEM_FIRST_WEEK_DAYS - 1}
union all
select 'twice_unsent', id::text, talent_id::text, name, location, created_at, day, null, null, null
from unsent where day between 0 and ${PERIODIC_PROBLEM_EARLY_DAYS - 1}
  and prev_status = 'completed' and prev_mailed = false
union all
select 'unsent_after_like', u.id::text, u.talent_id::text, u.name, u.location, u.created_at, u.day, null, null, null
from unsent u join liked using (id)
union all
select 'no_reason', id::text, talent_id::text, name, location, created_at, day, null, null, null
from unsent where conclusion is null
union all
select 'unsent_mail', u.id::text, u.talent_id::text, u.name, u.location, u.created_at, u.day, null, null, null
from unsent u
where u.conclusion ~* '(^|\\n)\\s*(\\*\\*)?\\s*(subject|제목)\\s*(\\*\\*)?\\s*:'
  or u.conclusion ~ '<invoke name="(deliver_career_email|write_email)"'
  or u.id in (select id from failed_sends)
union all
select 'lengthened_active', c.run_id, c.user_id::text, c.name, c.location, c.created_at,
  floor(extract(epoch from c.created_at - c.signed_up_at) / 86400)::int, c.from_days, c.to_days, c.reason
from changes c
where c.to_days > c.from_days
  and (c.signed_up_at > c.created_at - interval '${PERIODIC_PROBLEM_ACTIVE_DAYS} days'
    or ${actedBetween("c.user_id", `c.created_at - interval '${PERIODIC_PROBLEM_ACTIVE_DAYS} days'`, "c.created_at")})`;

/** 사례로 보여 줄 실행의 마지막 글. */
const NOTES_SQL = `
select r.id::text as run_id,
  left(nullif(btrim(case jsonb_typeof(r.coverage -> 'conclusion')
    when 'object' then r.coverage -> 'conclusion' ->> 'text'
    when 'string' then r.coverage ->> 'conclusion' end), ''), 1200) as note
from public.opportunity_discovery_run r
where r.id = any($1::uuid[])`;

type ProblemRow = {
  at: Date | string;
  day: number;
  from_days: number | string | null;
  key: PeriodicProblemKey | "strong_target";
  location: string;
  name: string;
  reason: string | null;
  run_id: string | null;
  to_days: number | string | null;
  user_id: string;
};

/** 실행 ID별, 입력에 들어간 후보 중 기준 이상인 fit들. 직전 집계 값을 이어 쓴다(같은 실행은 다시 만들어도 같다). */
type StrongFits = Record<string, number[]>;

function previousStrongFits(previous: unknown): StrongFits {
  const value = (previous as { strongFits?: unknown } | null)?.strongFits;
  if (!value || typeof value !== "object") return {};
  const kept: StrongFits = {};
  for (const [runId, fits] of Object.entries(value as Record<string, unknown>))
    if (Array.isArray(fits) && fits.every((fit) => typeof fit === "number")) kept[runId] = fits;
  return kept;
}

function iso(value: Date | string) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function kstDay(at: string) {
  return new Date(Date.parse(at) + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function kstMidnightMs(date: string) {
  return Date.parse(`${date}T00:00:00Z`) - KST_OFFSET_MS;
}

function numberOrUndefined(value: number | string | null) {
  if (value === null) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function fetchPeriodicProblems(args: {
  excludedEmails?: string[];
  from: string;
  to: string;
  /** 같은 화면의 직전 집계 값. */
  previous?: unknown;
}): Promise<PeriodicProblemsResponse & { strongFits: StrongFits }> {
  const startedMs = Date.now();
  const excludedEmails = Array.from(
    new Set(
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const startIso = new Date(kstMidnightMs(args.from)).toISOString();
  const endIso = new Date(Math.min(kstMidnightMs(args.to) + DAY_MS, startedMs)).toISOString();
  const rows = await readOnly<ProblemRow>(PROBLEMS_SQL, [startIso, endIso, excludedEmails]);

  // 좋은 후보: 실행 시작 시각 기준으로 입력 후보 목록을 다시 만들어 fit을 본다.
  const previous = previousStrongFits(args.previous);
  const targets = rows.filter((row) => row.key === "strong_target" && row.run_id);
  const strongFits: StrongFits = {};
  const missing: string[] = [];
  for (const row of targets) {
    if (previous[row.run_id!]) strongFits[row.run_id!] = previous[row.run_id!];
    else missing.push(row.run_id!);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += RUNS_PER_QUERY) chunks.push(missing.slice(i, i + RUNS_PER_QUERY));
  for (let i = 0; i < chunks.length; i += PARALLEL_QUERIES) {
    if (Date.now() - startedMs > REBUILD_BUDGET_MS) break;
    const results = await Promise.all(
      chunks.slice(i, i + PARALLEL_QUERIES).map((chunk) => readOnly<CandidateRow>(CANDIDATES_SQL, [chunk]))
    );
    for (const row of results.flat())
      strongFits[row.run_id] = (row.fits ?? [])
        .filter((fit): fit is number => typeof fit === "number" && fit >= PERIODIC_PROBLEM_STRONG_FIT)
        .sort((a, b) => b - a);
  }
  const rebuildPending = targets.filter((row) => !strongFits[row.run_id!]).length;

  const byKey = new Map<PeriodicProblemKey, ProblemRow[]>(PERIODIC_PROBLEM_KEYS.map((key) => [key, []]));
  for (const row of rows) {
    if (row.key === "strong_target") {
      if ((strongFits[row.run_id!]?.length ?? 0) >= PERIODIC_PROBLEM_STRONG_COUNT)
        byKey.get("strong_unsent")!.push(row);
    } else byKey.get(row.key)?.push(row);
  }

  const problems: PeriodicProblem[] = [];
  const shownRunIds = new Set<string>();
  for (const [key, matched] of byKey) {
    const countries = new Map<string, { count: number; people: Set<string> }>();
    const days = new Map<string, { country: string; count: number; day: string }>();
    for (const row of matched) {
      const country = countryFromLocation(row.location) ?? PERIODIC_MAIL_UNKNOWN_COUNTRY;
      const byCountry = countries.get(country) ?? { count: 0, people: new Set<string>() };
      byCountry.count += 1;
      byCountry.people.add(row.user_id);
      countries.set(country, byCountry);
      const day = kstDay(iso(row.at));
      const dayKey = `${day}|${country}`;
      const byDay = days.get(dayKey) ?? { country, count: 0, day };
      byDay.count += 1;
      days.set(dayKey, byDay);
    }
    const cases: PeriodicProblemCase[] = matched
      .map((row) => ({ at: iso(row.at), row }))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, PERIODIC_PROBLEM_CASE_LIMIT)
      .map(({ at, row }) => {
        if (row.run_id && key !== "lengthened_active") shownRunIds.add(row.run_id);
        return {
          at,
          country: countryFromLocation(row.location) ?? PERIODIC_MAIL_UNKNOWN_COUNTRY,
          day: row.day,
          name: row.name,
          note: row.reason,
          runId: row.run_id,
          userId: row.user_id,
          ...(key === "strong_unsent" ? { strongFits: strongFits[row.run_id!] } : {}),
          ...(key === "lengthened_active"
            ? { fromDays: numberOrUndefined(row.from_days), toDays: numberOrUndefined(row.to_days) }
            : {}),
        };
      });
    problems.push({
      cases,
      countries: Array.from(countries, ([country, value]) => ({ count: value.count, country, people: value.people.size })),
      days: Array.from(days.values()).sort((a, b) => a.day.localeCompare(b.day)),
      key,
    });
  }

  if (shownRunIds.size) {
    const notes = new Map(
      (await readOnly<{ note: string | null; run_id: string }>(NOTES_SQL, [Array.from(shownRunIds)])).map((row) => [
        row.run_id,
        row.note,
      ])
    );
    for (const problem of problems)
      if (problem.key !== "lengthened_active")
        for (const item of problem.cases) item.note = (item.runId && notes.get(item.runId)) || null;
  }

  return { filters: { from: args.from, to: args.to }, problems, rebuildPending, strongFits };
}
