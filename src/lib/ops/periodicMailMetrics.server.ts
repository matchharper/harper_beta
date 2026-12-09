import "server-only";

import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import {
  PERIODIC_MAIL_REACTION_HOURS,
  type PeriodicMailDay,
  type PeriodicMailMetricsResponse,
} from "@/lib/ops/periodicMailMetrics";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const HOUR_MS = 60 * 60 * 1_000;

// 사람: 지운 계정, 팀(matchharper.com), 제외어·테스트 계정이 들어간 이메일은 뺀다(리텐션 함수와 같은 기준).
/** 사람이 Harper 채팅에 보낸 메시지: 직접 쓴 것과 채팅 버튼으로 보낸 것(updateMetrics.sql.ts와 같은 범위). */
const CHAT_MESSAGE_TYPES = [
  "chat",
  TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST,
  "agent_introduction_action",
  "career_form_response",
]
  .map((type) => `'${type}'`)
  .join(", ");

const INCLUDED_USERS_SQL = `
  select u.user_id
  from public.talent_users u
  where u.deleted_at is null
    and split_part(lower(coalesce(u.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from unnest($3::text[]) term(value)
      where nullif(btrim(term.value), '') is not null
        and position(lower(btrim(term.value)) in lower(coalesce(u.email, ''))) > 0
    )`;

/**
 * $1·$2: 실행이 만들어진 기간 [시작, 끝). $3: 제외할 이메일 조각. $4: 반응을 세는 시간.
 * 정기 실행은 예약 키 career_check_in이 사건에 들어 있는 career_schedule_due 실행이다(Harper 기본 주기 실행).
 * 메일은 그 실행이 보낸 career_agent 메일(metadata.discoveryRunId)이고, 반응은 메일 뒤 72시간 안의 본인 행동이다.
 * 반응 기록은 메일을 받은 사람 것만 읽는다. 방문은 /ops 리텐션의 활동 로그와 같은 정의다: login_completed와
 * career_ 로그 중 Harper가 남긴 career_tool_call*·career_provider_usage를 뺀 것.
 */
const PERIODIC_MAIL_DAYS_SQL = `
with
included as materialized (${INCLUDED_USERS_SQL}),
runs as materialized (
  select r.id, r.talent_id, r.status, (r.created_at at time zone 'Asia/Seoul')::date as day
  from public.opportunity_discovery_run r
  join included on included.user_id = r.talent_id
  where r.trigger = 'career_schedule_due'
    and r.created_at >= $1::timestamptz and r.created_at < $2::timestamptz
    and r.trigger_payload -> 'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]'
),
started as (
  select day, count(*)::int as started, count(*) filter (where cancelled)::int as cancelled
  from (select day, talent_id, bool_and(status = 'cancelled') as cancelled from runs group by day, talent_id) person
  group by day
),
mailed_runs as materialized (
  select distinct on (runs.id) runs.id, runs.talent_id, runs.day, m.occurred_at as sent_at,
    (m.metadata ->> 'resendFirstOpenedAt')::timestamptz as opened_at
  from runs
  join public.career_email_messages m on (m.metadata ->> 'discoveryRunId')::uuid = runs.id
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.created_at >= $1::timestamptz
  order by runs.id, m.occurred_at
),
mailed_users as materialized (select distinct talent_id as user_id from mailed_runs),
events as materialized (
  select l.user_id, l.created_at as at,
    case when l.type in ('career_click_apply_with_harper', 'career_click_history_external_apply_with_harper')
      then 'apply' else 'visit' end as kind
  from public.logs l
  join mailed_users using (user_id)
  where l.created_at >= $1::timestamptz
    and (l.type = 'login_completed' or left(coalesce(l.type, ''), 7) = 'career_')
    and left(coalesce(l.type, ''), 16) <> 'career_tool_call'
    and coalesce(l.type, '') <> 'career_provider_usage'
  union all
  select t.user_id, t.created_at, 'chat'
  from public.talent_messages t
  join mailed_users using (user_id)
  where t.role = 'user' and t.created_at >= $1::timestamptz
    and coalesce(t.message_type, 'chat') in (${CHAT_MESSAGE_TYPES})
  union all
  select e.talent_id, e.occurred_at, 'reply'
  from public.career_email_messages e
  join mailed_users on mailed_users.user_id = e.talent_id
  where e.direction = 'inbound' and e.mail_type = 'inbound_reply' and e.occurred_at >= $1::timestamptz
  union all
  select o.talent_id, t.at, 'opportunity'
  from public.talent_opportunity_recommendation o
  join mailed_users on mailed_users.user_id = o.talent_id
  cross join lateral (values (o.clicked_at), (o.feedback_at)) t(at)
  where t.at >= $1::timestamptz
  union all
  select s.user_id, s.career_email_unsubscribed_at, 'unsubscribe'
  from public.talent_setting s
  join mailed_users using (user_id)
  where s.career_email_unsubscribed_at >= $1::timestamptz
),
person_days as (
  select r.day, r.talent_id,
    bool_or(r.opened_at < r.sent_at + make_interval(hours => $4::int)) as opened,
    bool_or(ev.kind in ('visit', 'apply')) as visited,
    bool_or(ev.kind = 'chat') as chatted,
    bool_or(ev.kind = 'reply') as replied,
    bool_or(ev.kind = 'opportunity') as opportunity,
    bool_or(ev.kind = 'apply') as applied,
    bool_or(ev.kind = 'unsubscribe') as unsubscribed
  from mailed_runs r
  left join events ev
    on ev.user_id = r.talent_id
    and ev.at >= r.sent_at and ev.at < r.sent_at + make_interval(hours => $4::int)
  group by r.day, r.talent_id
),
mailed as (
  select day,
    count(*)::int as mailed,
    count(*) filter (where opened)::int as opened,
    count(*) filter (where visited)::int as visited,
    count(*) filter (where chatted)::int as chatted,
    count(*) filter (where replied)::int as replied,
    count(*) filter (where opportunity)::int as opportunity,
    count(*) filter (where applied)::int as applied,
    count(*) filter (where visited or replied)::int as returned,
    count(*) filter (where unsubscribed)::int as unsubscribed
  from person_days
  group by day
)
select started.day::text as day, started.started, started.cancelled,
  coalesce(mailed.mailed, 0) as mailed, coalesce(mailed.opened, 0) as opened,
  coalesce(mailed.visited, 0) as visited, coalesce(mailed.chatted, 0) as chatted,
  coalesce(mailed.replied, 0) as replied, coalesce(mailed.opportunity, 0) as opportunity,
  coalesce(mailed.applied, 0) as applied, coalesce(mailed.returned, 0) as returned,
  coalesce(mailed.unsubscribed, 0) as unsubscribed
from started left join mailed using (day)
order by started.day`;

/** 지금 켜진 정기 실행 예약과, 그중 다음 실행 시각이 하루 넘게 지난 것(스케줄러가 못 집은 예약). */
const PERIODIC_SCHEDULES_SQL = `
with included as materialized (${INCLUDED_USERS_SQL.replaceAll("$3", "$1")})
select
  count(*)::int as active,
  count(*) filter (where s.next_run_at < now() - interval '1 day')::int as overdue
from public.talent_agent_schedules s
join included on included.user_id = s.talent_id
where s.schedule_key = 'career_check_in' and s.status = 'active'`;

type DayRow = Omit<PeriodicMailDay, "windowComplete">;

function kstMidnightMs(date: string) {
  return Date.parse(`${date}T00:00:00Z`) - KST_OFFSET_MS;
}

export async function fetchPeriodicMailMetrics(args: {
  excludedEmails?: string[];
  from: string;
  to: string;
}): Promise<PeriodicMailMetricsResponse> {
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
  const [rows, schedules] = await Promise.all([
    readOnly<DayRow>(PERIODIC_MAIL_DAYS_SQL, [startIso, endIso, excludedEmails, PERIODIC_MAIL_REACTION_HOURS]),
    readOnly<{ active: number; overdue: number }>(PERIODIC_SCHEDULES_SQL, [excludedEmails]),
  ]);
  return {
    days: rows.map((row) => ({
      ...row,
      // 그날 마지막 메일이 나간 뒤 72시간이 지났는가.
      windowComplete: kstMidnightMs(row.day) + DAY_MS + PERIODIC_MAIL_REACTION_HOURS * HOUR_MS <= nowMs,
    })),
    filters: { from: args.from, to: args.to },
    schedules: schedules[0] ?? { active: 0, overdue: 0 },
  };
}
