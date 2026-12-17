import "server-only";

import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import { PERIODIC_MAIL_UNSUBSCRIBE_SINCE } from "@/lib/ops/periodicMailMetrics";
import {
  PERIODIC_CADENCE_LOOKBACK_DAYS,
  PERIODIC_CADENCE_PERSON_DAYS,
  PERIODIC_CADENCE_RETURN_DAYS,
  mailBucketOf,
  silenceBucketOf,
  type PeriodicCadenceCell,
  type PeriodicCadenceChange,
  type PeriodicCadenceChoice,
  type PeriodicCadenceDay,
  type PeriodicCadenceMetricsResponse,
  type PeriodicCadencePersonResponse,
} from "@/lib/ops/periodicCadenceMetrics";
import { fetchPeriodicCadenceWatch } from "@/lib/ops/periodicCadenceWatch.server";
import { EMAIL_UNSUBSCRIBE_PAUSE_SQL } from "@/lib/ops/periodicMailMetrics.server";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

/** 사람이 Harper 채팅에 보낸 메시지: 직접 쓴 것과 채팅 버튼으로 보낸 것(periodicMailMetrics.server.ts와 같은 범위). */
const CHAT_MESSAGE_TYPES = [
  "chat",
  TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST,
  "agent_introduction_action",
  "career_form_response",
]
  .map((type) => `'${type}'`)
  .join(", ");

/** 방문: /ops 리텐션의 활동 로그와 같은 정의(login_completed와, Harper가 남긴 것을 뺀 career_ 로그). */
const VISIT_LOG_FILTER = `(l.type = 'login_completed' or left(coalesce(l.type, ''), 7) = 'career_')
    and left(coalesce(l.type, ''), 16) <> 'career_tool_call'
    and coalesce(l.type, '') <> 'career_provider_usage'`;

/**
 * Harper가 스스로 기본 실행 주기를 바꾼 기록: career_agent가 career_check_in 예약의 간격을 고쳤고, 사람의 메시지에서
 * 나온 것이 아니다. 정기 실행과는 실행 ID(옛 런타임과 12/10 뒤)나, 그 실행이 도는 동안 같은 사람에게 남은 시각으로 잇는다.
 * $user가 있으면 그 사람 것만 읽는다.
 */
function harperCadenceChangesSql(from: string, to: string, user?: string) {
  return `
  select o.user_id, o.created_at, (o.request ->> 'interval_days')::numeric as to_days,
    nullif(o.request ->> 'background_run_id', '') as run_id,
    nullif(btrim(o.request ->> 'reason'), '') as reason,
    nullif(btrim(o.request ->> 'instruction'), '') as instruction
  from public.talent_external_operations o
  join public.talent_agent_schedules s
    on s.id = (o.request ->> 'schedule_id')::uuid and s.schedule_key = 'career_check_in'
  where o.kind = 'career_schedule_mutation'
    and o.status = 'completed'
    and o.request ->> 'actor' = 'career_agent'
    and o.request ->> 'action' = 'update'
    and o.request ->> 'interval_days' is not null
    and o.request ->> 'source_message_id' is null
    and coalesce(o.request ->> 'execution_environment', 'production') = 'production'
    and o.created_at >= ${from} and o.created_at < ${to}
    ${user ? `and o.user_id = ${user}` : ""}`;
}

const RUN_LINK = `(o.run_id = r.id::text
      or (o.run_id is null and o.created_at >= r.at and o.created_at <= coalesce(r.completed_at, r.at) + interval '1 minute'))`;

/**
 * $1·$2: 실행이 만들어진 기간 [시작, 끝). $3: 제외할 이메일 조각.
 * 정기 실행은 예약 키 career_check_in이 사건에 들어 있는 career_schedule_due 실행 중 끝까지 돈 것이다(취소된 실행은
 * 그 사람이 먼저 행동했거나 예약이 바뀐 것이라 Harper의 선택이 아니다). 바꾸기 전 주기는 그 실행 사건의 intervalDays다.
 * 실행마다 그때까지의 마지막 본인 행동(방문·채팅·메일 답장, 가입도 행동으로 본다)과 그 뒤 받은 정기 메일 수, 실행 뒤 첫
 * 행동을 한 시간선에서 계산한다. 방문은 하루의 처음과 마지막만 남긴다.
 */
const PERIODIC_CADENCE_RUNS_SQL = `
with
included as materialized (
  select u.user_id, u.created_at as signed_up_at, u.name
  from public.talent_users u
  where u.deleted_at is null
    and split_part(lower(coalesce(u.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from unnest($3::text[]) term(value)
      where nullif(btrim(term.value), '') is not null
        and position(lower(btrim(term.value)) in lower(coalesce(u.email, ''))) > 0
    )
),
runs as materialized (
  select r.id, r.talent_id, r.created_at as at, r.completed_at,
    (select (e ->> 'intervalDays')::numeric
      from jsonb_array_elements(r.trigger_payload -> 'sourceEvents') e
      where e ->> 'scheduleKey' = 'career_check_in' limit 1) as from_days,
    nullif(btrim(r.coverage -> 'conclusion' ->> 'text'), '') as conclusion
  from public.opportunity_discovery_run r
  join included i on i.user_id = r.talent_id
  where r.trigger = 'career_schedule_due' and r.status = 'completed'
    and r.created_at >= $1::timestamptz and r.created_at < $2::timestamptz
    and r.trigger_payload -> 'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]'
),
people as materialized (select distinct talent_id as user_id from runs),
changes as materialized (
  select distinct on (r.id) r.id as run_id, o.to_days, o.reason, o.instruction
  from runs r
  join (${harperCadenceChangesSql("$1::timestamptz", "$2::timestamptz + interval '1 day'")}) o
    on o.user_id = r.talent_id and ${RUN_LINK}
  order by r.id, o.created_at desc
),
mailed as materialized (
  select distinct (m.metadata ->> 'discoveryRunId') as run_id
  from public.career_email_messages m
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.created_at >= $1::timestamptz and m.metadata ? 'discoveryRunId'
),
actions as materialized (
  select l.user_id, unnest(array[min(l.created_at), max(l.created_at)]) as at
  from public.logs l
  join people using (user_id)
  where l.created_at >= $1::timestamptz - interval '${PERIODIC_CADENCE_LOOKBACK_DAYS} days'
    and l.created_at < $2::timestamptz + interval '${PERIODIC_CADENCE_RETURN_DAYS} days'
    and ${VISIT_LOG_FILTER}
  group by l.user_id, (l.created_at at time zone 'Asia/Seoul')::date
  union all
  select t.user_id, t.created_at
  from public.talent_messages t
  join people using (user_id)
  where t.role = 'user' and t.created_at >= $1::timestamptz - interval '${PERIODIC_CADENCE_LOOKBACK_DAYS} days'
    and coalesce(t.message_type, 'chat') in (${CHAT_MESSAGE_TYPES})
  union all
  select e.talent_id, e.occurred_at
  from public.career_email_messages e
  join people on people.user_id = e.talent_id
  where e.direction = 'inbound' and e.mail_type = 'inbound_reply'
    and e.occurred_at >= $1::timestamptz - interval '${PERIODIC_CADENCE_LOOKBACK_DAYS} days'
  union all
  select i.user_id, i.signed_up_at from included i join people using (user_id)
),
mails as materialized (
  select m.talent_id as user_id, m.occurred_at as at
  from public.career_email_messages m
  join people on people.user_id = m.talent_id
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.occurred_at >= $1::timestamptz - interval '${PERIODIC_CADENCE_LOOKBACK_DAYS} days'
    and m.occurred_at < $2::timestamptz
),
timeline as (
  select user_id, at, 0 as ord, null::uuid as run_id, at as action_at, 0 as mail from actions
  union all select user_id, at, 1, null, null, 1 from mails
  union all select talent_id, at, 2, id, null, 0 from runs
),
carried as (
  select user_id, at, ord, run_id,
    max(action_at) over before as last_action_at,
    sum(mail) over before as mails_so_far,
    min(action_at) over after as next_action_at
  from timeline
  window before as (partition by user_id order by at, ord rows between unbounded preceding and current row),
    after as (partition by user_id order by at, ord rows between current row and unbounded following)
),
-- 메일 수는 쌓이기만 하므로, 앞선 행동 줄들의 최댓값이 마지막 행동 때까지 받은 수다.
at_runs as (
  select run_id, ord, last_action_at, next_action_at,
    mails_so_far - coalesce(max(case when ord = 0 then mails_so_far end) over (
      partition by user_id order by at, ord rows between unbounded preceding and current row), 0) as unanswered
  from carried
)
select r.id::text as run_id, r.talent_id::text as user_id, r.at, r.from_days, c.to_days,
  (m.run_id is not null) as mailed,
  a.last_action_at, a.next_action_at, greatest(a.unanswered, 0)::int as unanswered,
  (select min(o.created_at) from public.talent_external_operations o
    where o.user_id = r.talent_id and o.created_at > r.at and ${EMAIL_UNSUBSCRIBE_PAUSE_SQL}) as unsubscribed_at,
  case when c.run_id is not null then i.name end as name,
  c.reason, c.instruction,
  case when c.run_id is not null then left(r.conclusion, 4000) end as conclusion
from runs r
join at_runs a on a.run_id = r.id and a.ord = 2
join included i on i.user_id = r.talent_id
left join changes c on c.run_id = r.id
left join mailed m on m.run_id = r.id::text`;

/**
 * $1·$2: 바꾼 기간 [시작, 끝). $3: 제외할 이메일 조각. Harper가 사람의 메시지 없이 기본 실행 주기를 바꿨고, 그 실행이
 * 정기 실행(career_schedule_due)이 아닌 것. 바꾸기 전 주기는 같은 예약의 바로 앞 변경에서 읽는다.
 */
const PERIODIC_CADENCE_OTHER_CHANGES_SQL = `
with ops as (
  select o.user_id, o.created_at, o.request,
    (o.request ->> 'interval_days')::numeric as to_days,
    lag((o.request ->> 'interval_days')::numeric) over (partition by o.request ->> 'schedule_id' order by o.created_at) as from_days
  from public.talent_external_operations o
  join public.talent_agent_schedules s
    on s.id = (o.request ->> 'schedule_id')::uuid and s.schedule_key = 'career_check_in'
  where o.kind = 'career_schedule_mutation'
    and o.status = 'completed'
    and o.request ->> 'interval_days' is not null
    and coalesce(o.request ->> 'execution_environment', 'production') = 'production'
    and o.created_at < $2::timestamptz
)
select o.user_id::text, o.created_at as at, o.from_days, o.to_days, coalesce(u.name, '') as name, r.trigger,
  coalesce(nullif(btrim(o.request ->> 'reason'), ''), left(nullif(btrim(r.coverage -> 'conclusion' ->> 'text'), ''), 4000)) as reason
from ops o
join public.opportunity_discovery_run r on r.id::text = o.request ->> 'background_run_id'
join public.talent_users u on u.user_id = o.user_id
where o.created_at >= $1::timestamptz
  and o.request ->> 'actor' = 'career_agent'
  and o.request ->> 'source_message_id' is null
  and r.trigger <> 'career_schedule_due'
  and u.deleted_at is null
  and split_part(lower(coalesce(u.email, '')), '@', 2) <> 'matchharper.com'
  and not exists (
    select 1 from unnest($3::text[]) term(value)
    where nullif(btrim(term.value), '') is not null
      and position(lower(btrim(term.value)) in lower(coalesce(u.email, ''))) > 0
  )
order by o.created_at desc`;

type OtherChangeRow = {
  at: Date | string;
  from_days: number | string | null;
  name: string;
  reason: string | null;
  to_days: number | string;
  trigger: string;
  user_id: string;
};

type RunRow = {
  at: Date | string;
  conclusion: string | null;
  from_days: number | string | null;
  instruction: string | null;
  last_action_at: Date | string | null;
  mailed: boolean;
  name: string | null;
  next_action_at: Date | string | null;
  reason: string | null;
  run_id: string;
  to_days: number | string | null;
  unanswered: number;
  unsubscribed_at: Date | string | null;
  user_id: string;
};

function kstMidnightMs(date: string) {
  return Date.parse(`${date}T00:00:00Z`) - KST_OFFSET_MS;
}

function kstDay(ms: number) {
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function ms(value: Date | string | null) {
  return value === null ? null : new Date(value).getTime();
}

function numberOrNull(value: number | string | null) {
  if (value === null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function choiceOf(fromDays: number | null, toDays: number | null, mailed: boolean): PeriodicCadenceChoice {
  // 바꾸기 전 주기를 모르면 기본(3일)과 견준다.
  if (toDays !== null && toDays !== (fromDays ?? 3)) return toDays > (fromDays ?? 3) ? "longer" : "shorter";
  return mailed ? "mailed" : "quiet";
}

export async function fetchPeriodicCadenceMetrics(args: {
  excludedEmails?: string[];
  from: string;
  to: string;
}): Promise<PeriodicCadenceMetricsResponse> {
  const excludedEmails = Array.from(
    new Set(
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const nowMs = Date.now();
  const startIso = new Date(kstMidnightMs(args.from)).toISOString();
  const endIso = new Date(Math.min(kstMidnightMs(args.to) + DAY_MS, nowMs)).toISOString();
  const [rows, watch, otherRows] = await Promise.all([
    readOnly<RunRow>(PERIODIC_CADENCE_RUNS_SQL, [startIso, endIso, excludedEmails]),
    fetchPeriodicCadenceWatch({ excludedEmails, from: args.from, to: args.to }),
    readOnly<OtherChangeRow>(PERIODIC_CADENCE_OTHER_CHANGES_SQL, [startIso, endIso, excludedEmails]),
  ]);

  const unsubscribeSinceMs = kstMidnightMs(PERIODIC_MAIL_UNSUBSCRIBE_SINCE);
  const returnMs = PERIODIC_CADENCE_RETURN_DAYS * DAY_MS;
  const cells = new Map<string, PeriodicCadenceCell>();
  const days = new Map<string, PeriodicCadenceDay>();
  const changes: PeriodicCadenceChange[] = [];

  for (const row of rows) {
    const atMs = ms(row.at)!;
    const fromDays = numberOrNull(row.from_days);
    const toDays = numberOrNull(row.to_days);
    const choice = choiceOf(fromDays, toDays, row.mailed);
    const lastActionMs = ms(row.last_action_at);
    const silenceDays = lastActionMs === null ? null : Math.floor((atMs - lastActionMs) / DAY_MS);
    const nextActionMs = ms(row.next_action_at);
    const unsubscribedMs = ms(row.unsubscribed_at);
    const eligible = atMs + returnMs <= nowMs;
    const returned = eligible && nextActionMs !== null && nextActionMs <= atMs + returnMs;
    const unsubscribeEligible = eligible && atMs >= unsubscribeSinceMs;
    const unsubscribed =
      unsubscribeEligible && unsubscribedMs !== null && unsubscribedMs > atMs && unsubscribedMs <= atMs + returnMs;

    const silence = silenceBucketOf(silenceDays);
    const mails = mailBucketOf(row.unanswered);
    const key = `${silence}|${mails}|${choice}`;
    const cell = cells.get(key) ?? {
      choice,
      eligible: 0,
      mails,
      returned: 0,
      runs: 0,
      silence,
      unsubscribeEligible: 0,
      unsubscribed: 0,
    };
    cell.runs += 1;
    if (eligible) cell.eligible += 1;
    if (returned) cell.returned += 1;
    if (unsubscribeEligible) cell.unsubscribeEligible += 1;
    if (unsubscribed) cell.unsubscribed += 1;
    cells.set(key, cell);

    const day = kstDay(atMs);
    const dayRow = days.get(day) ?? { day, longer: 0, mailed: 0, quiet: 0, shorter: 0 };
    dayRow[choice] += 1;
    days.set(day, dayRow);

    if (choice === "longer" || choice === "shorter") {
      const reason = row.reason ?? row.conclusion ?? row.instruction;
      changes.push({
        at: new Date(atMs).toISOString(),
        eligible,
        fromDays,
        mailed: row.mailed,
        name: row.name ?? "",
        nextActionAt: nextActionMs === null || nextActionMs < atMs ? null : new Date(nextActionMs).toISOString(),
        reason,
        reasonSource: row.reason ? "operation" : row.conclusion ? "conclusion" : row.instruction ? "instruction" : null,
        runId: row.run_id,
        silenceDays,
        toDays: toDays!,
        unansweredMails: row.unanswered,
        unsubscribedAt: unsubscribedMs !== null && unsubscribedMs > atMs ? new Date(unsubscribedMs).toISOString() : null,
        userId: row.user_id,
      });
    }
  }

  changes.sort((a, b) => b.at.localeCompare(a.at));
  return {
    cells: Array.from(cells.values()),
    changes,
    days: Array.from(days.values()).sort((a, b) => a.day.localeCompare(b.day)),
    filters: { from: args.from, to: args.to },
    otherChanges: otherRows.map((row) => ({
      at: new Date(row.at).toISOString(),
      fromDays: numberOrNull(row.from_days),
      name: row.name,
      reason: row.reason,
      toDays: Number(row.to_days),
      trigger: row.trigger,
      userId: row.user_id,
    })),
    watch,
  };
}

/** $1: 사람, $2·$3: 띠의 범위 [시작, 끝). */
const PERIODIC_CADENCE_PERSON_SQL = `
with
runs as (
  select r.id, r.created_at as at, r.completed_at,
    (select (e ->> 'intervalDays')::numeric
      from jsonb_array_elements(r.trigger_payload -> 'sourceEvents') e
      where e ->> 'scheduleKey' = 'career_check_in' limit 1) as from_days
  from public.opportunity_discovery_run r
  where r.talent_id = $1::uuid and r.trigger = 'career_schedule_due' and r.status = 'completed'
    and r.created_at >= $2::timestamptz and r.created_at < $3::timestamptz
    and r.trigger_payload -> 'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]'
),
changes as (
  select distinct on (r.id) r.id, o.to_days
  from runs r
  join (${harperCadenceChangesSql("$2::timestamptz", "$3::timestamptz", "$1::uuid")}) o on ${RUN_LINK}
  order by r.id, o.created_at desc
),
mails as (
  select m.occurred_at as at, m.metadata ->> 'discoveryRunId' as run_id
  from public.career_email_messages m
  where m.talent_id = $1::uuid and m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.occurred_at >= $2::timestamptz and m.occurred_at < $3::timestamptz
)
select 'visit' as kind, min(l.created_at) as at, null::numeric as from_days, null::numeric as to_days
from public.logs l
where l.user_id = $1::uuid and l.created_at >= $2::timestamptz and l.created_at < $3::timestamptz and ${VISIT_LOG_FILTER}
group by (l.created_at at time zone 'Asia/Seoul')::date
union all
select 'chat', t.created_at, null, null
from public.talent_messages t
where t.user_id = $1::uuid and t.role = 'user' and t.created_at >= $2::timestamptz and t.created_at < $3::timestamptz
  and coalesce(t.message_type, 'chat') in (${CHAT_MESSAGE_TYPES})
union all
select 'reply', e.occurred_at, null, null
from public.career_email_messages e
where e.talent_id = $1::uuid and e.direction = 'inbound' and e.mail_type = 'inbound_reply'
  and e.occurred_at >= $2::timestamptz and e.occurred_at < $3::timestamptz
union all
select 'mail', at, null, null from mails
union all
select 'quiet_run', r.at, null, null from runs r
where not exists (select 1 from mails m where m.run_id = r.id::text)
union all
select 'change', r.at, r.from_days, c.to_days from runs r join changes c on c.id = r.id
union all
select 'change', o.created_at, o.from_days, o.to_days
from (
  select o.created_at, o.request, (o.request ->> 'interval_days')::numeric as to_days,
    lag((o.request ->> 'interval_days')::numeric) over (order by o.created_at) as from_days
  from public.talent_external_operations o
  join public.talent_agent_schedules s
    on s.id = (o.request ->> 'schedule_id')::uuid and s.schedule_key = 'career_check_in'
  where o.user_id = $1::uuid and o.kind = 'career_schedule_mutation' and o.status = 'completed'
    and o.request ->> 'interval_days' is not null
    and coalesce(o.request ->> 'execution_environment', 'production') = 'production'
    and o.created_at < $3::timestamptz
) o
join public.opportunity_discovery_run r on r.id::text = o.request ->> 'background_run_id'
where o.created_at >= $2::timestamptz
  and o.request ->> 'actor' = 'career_agent' and o.request ->> 'source_message_id' is null
  and r.trigger <> 'career_schedule_due'
order by 2`;

type PersonRow = {
  at: Date | string;
  from_days: number | string | null;
  kind: "change" | "chat" | "mail" | "quiet_run" | "reply" | "visit";
  to_days: number | string | null;
};

export async function fetchPeriodicCadencePerson(args: { userId: string; at: string }): Promise<PeriodicCadencePersonResponse> {
  const centerMs = new Date(args.at).getTime();
  const from = new Date(centerMs - PERIODIC_CADENCE_PERSON_DAYS.before * DAY_MS).toISOString();
  const to = new Date(Math.min(centerMs + PERIODIC_CADENCE_PERSON_DAYS.after * DAY_MS, Date.now())).toISOString();
  const rows = await readOnly<PersonRow>(PERIODIC_CADENCE_PERSON_SQL, [args.userId, from, to]);
  const result: PeriodicCadencePersonResponse = { actions: [], changes: [], from, mails: [], quietRuns: [], to };
  for (const row of rows) {
    const at = new Date(row.at).toISOString();
    if (row.kind === "mail") result.mails.push(at);
    else if (row.kind === "quiet_run") result.quietRuns.push(at);
    else if (row.kind === "change") {
      const toDays = numberOrNull(row.to_days);
      if (toDays !== null) result.changes.push({ at, fromDays: numberOrNull(row.from_days), toDays });
    } else result.actions.push({ at, kind: row.kind });
  }
  return result;
}
