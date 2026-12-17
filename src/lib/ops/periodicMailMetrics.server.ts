import "server-only";

import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import { CONTACT_HOURS } from "@/lib/career/schedules/contactHours";
import { countryFromLocation, guessTimeZoneFromLocation, validTimeZone } from "@/lib/ops/locationTimeZone";
import {
  PERIODIC_MAIL_REACTION_WINDOWS,
  PERIODIC_MAIL_SEND_HOUR_WINDOW,
  PERIODIC_MAIL_UNKNOWN_COUNTRY,
  type PeriodicMailDay,
  type PeriodicMailActionHour,
  type PeriodicMailAfterSignupDay,
  type PeriodicMailMetricsResponse,
  type PeriodicMailReaction,
  type PeriodicMailReactionWindow,
  type PeriodicMailSendHour,
} from "@/lib/ops/periodicMailMetrics";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import type { UpdateMetricsPeriodicMailRow } from "@/lib/ops/updateMetrics";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";
import { buildTalentToolUsageLogType } from "@/lib/talentOnboarding/toolUsageLog";

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const HOUR_MS = 60 * 60 * 1_000;

// 사람: 지운 계정, 팀(matchharper.com), 제외어·테스트 계정이 들어간 이메일은 뺀다(리텐션 함수와 같은 기준).
/** 사람이 Harper 채팅에 보낸 메시지: 직접 쓴 것과 채팅 버튼으로 보낸 것(updateMetrics.sql.ts와 같은 범위). */
export const CHAT_MESSAGE_TYPES = [
  "chat",
  TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST,
  "agent_introduction_action",
  "career_form_response",
]
  .map((type) => `'${type}'`)
  .join(", ");

/** Harper가 search_opportunities를 부를 때마다 남는 로그(사람·시각만 있고 실행 ID는 없다). */
export const SEARCH_LOG_TYPE = buildTalentToolUsageLogType("search_opportunities");

/**
 * Career 메일 수신 거부: 메일의 수신 거부 링크가 Harper 정기 실행을 일시 중지한 변경(careerEmailSubscription.server.ts).
 * 별칭 o인 talent_external_operations 줄에 붙이는 조건이다.
 */
export const EMAIL_UNSUBSCRIBE_PAUSE_SQL = `o.kind = 'career_schedule_mutation' and o.status = 'completed'
  and o.request ->> 'action' = 'pause' and o.request ->> 'reason' = 'email unsubscribe'`;

export const INCLUDED_USERS_SQL = `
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
 * $1·$2: 실행이 만들어진 기간 [시작, 끝). $3: 제외할 이메일 조각.
 * 정기 실행은 예약 키 career_check_in이 사건에 들어 있는 career_schedule_due 실행이다(Harper 기본 주기 실행).
 * 메일은 그 실행이 보낸 career_agent 메일(metadata.discoveryRunId)이고, 반응은 메일 뒤 정해진 시간 안의 본인 행동이다.
 * 반응 기록은 메일을 받은 사람 것만 읽는다. 방문은 /ops 리텐션의 활동 로그와 같은 정의다: login_completed와
 * career_ 로그 중 Harper가 남긴 career_tool_call*·career_provider_usage를 뺀 것.
 */
export const PERIODIC_MAIL_BASE_CTES = `
with
included as materialized (${INCLUDED_USERS_SQL}),
runs as materialized (
  select r.id, r.talent_id, r.status, (r.created_at at time zone 'Asia/Seoul')::date as day,
    coalesce(r.started_at, r.created_at) as started_at, r.completed_at,
    coalesce(nullif(btrim(u.current_location), ''), nullif(btrim(u.location), ''), '') as location, u.time_zone
  from public.opportunity_discovery_run r
  join included on included.user_id = r.talent_id
  join public.talent_users u on u.user_id = r.talent_id
  where r.trigger = 'career_schedule_due'
    and r.created_at >= $1::timestamptz and r.created_at < $2::timestamptz
    and r.trigger_payload -> 'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]'
),
mailed_runs as materialized (
  select distinct on (runs.id) runs.id, runs.talent_id, runs.day, runs.location, runs.time_zone,
    m.occurred_at as sent_at, (m.metadata ->> 'resendFirstOpenedAt')::timestamptz as opened_at
  from runs
  join public.career_email_messages m on m.metadata ->> 'discoveryRunId' = runs.id::text
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.created_at >= $1::timestamptz
  order by runs.id, m.occurred_at
),
mailed_users as materialized (select distinct talent_id as user_id from mailed_runs),
events as materialized (
  select l.user_id, l.created_at as at, 'visit' as kind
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
  select o.user_id, o.created_at, 'unsubscribe'
  from public.talent_external_operations o
  join mailed_users using (user_id)
  where ${EMAIL_UNSUBSCRIBE_PAUSE_SQL} and o.created_at >= $1::timestamptz
)`;

const WINDOWS = PERIODIC_MAIL_REACTION_WINDOWS.map(Number);
const REACTION_KINDS = ["unsubscribe", "visit", "chat", "reply"] as const;
const REACTION_COLUMNS = {
  chat: "chatted",
  opened: "opened",
  reply: "replied",
  unsubscribe: "unsubscribed",
  visit: "visited",
} as const;

/** 날짜·위치별 사람 수와 24·48·72시간 안의 반응. 위치는 서버에서 나라로 묶는다. */
const PERIODIC_MAIL_DAYS_SQL = `
${PERIODIC_MAIL_BASE_CTES},
started as (
  select day, location, count(*)::int as started, count(*) filter (where cancelled)::int as cancelled,
    count(*) filter (where not cancelled and not mailed)::int as unmailed,
    count(*) filter (where not cancelled and not mailed and searched)::int as unmailed_searched
  from (
    select runs.day, runs.talent_id, runs.location, bool_and(runs.status = 'cancelled') as cancelled,
      bool_or(mailed_runs.id is not null) as mailed,
      -- 실행 ID가 로그에 없어서, 같은 사람의 search_opportunities 로그가 실행 시작~끝 사이에 있으면 그 실행이 검색한 것으로 센다.
      bool_or(runs.status <> 'cancelled' and exists (
        select 1 from public.logs l
        where l.type = '${SEARCH_LOG_TYPE}' and l.user_id = runs.talent_id
          and l.created_at >= runs.started_at and l.created_at <= coalesce(runs.completed_at, now())
      )) as searched
    from runs left join mailed_runs on mailed_runs.id = runs.id
    group by runs.day, runs.talent_id, runs.location
  ) person
  group by day, location
),
person_days as (
  select r.day, r.talent_id, r.location,
    ${WINDOWS.flatMap((hours) => [
      `bool_or(r.opened_at < r.sent_at + interval '${hours} hours') as opened_${hours}`,
      ...REACTION_KINDS.map(
        (kind) =>
          `bool_or(ev.kind = '${kind}' and ev.at < r.sent_at + interval '${hours} hours') as ${REACTION_COLUMNS[kind]}_${hours}`
      ),
    ]).join(",\n    ")}
  from mailed_runs r
  left join events ev
    on ev.user_id = r.talent_id
    and ev.at >= r.sent_at and ev.at < r.sent_at + interval '${Math.max(...WINDOWS)} hours'
  group by r.day, r.talent_id, r.location
),
mailed as (
  select day, location, count(*)::int as mailed,
    ${WINDOWS.flatMap((hours) =>
      Object.values(REACTION_COLUMNS).map(
        (column) => `count(*) filter (where ${column}_${hours})::int as ${column}_${hours}`
      )
    ).join(",\n    ")}
  from person_days
  group by day, location
)
select started.day::text as day, started.location, started.started, started.cancelled,
  started.unmailed, started.unmailed_searched,
  coalesce(mailed.mailed, 0) as mailed,
  ${WINDOWS.flatMap((hours) =>
    Object.values(REACTION_COLUMNS).map((column) => `coalesce(mailed.${column}_${hours}, 0) as ${column}_${hours}`)
  ).join(",\n  ")}
from started left join mailed using (day, location)
order by started.day`;

/**
 * 24시간이 다 지난 메일마다 받는 사람의 시간대 재료와 24시간 안의 반응, 그리고 첫 열람·첫 답장·첫 돌아옴 시각.
 * 시간대는 저장된 브라우저 시간대가 먼저이고, 없으면 프로필 위치로 추정한다(서버에서).
 */
const PERIODIC_MAIL_SEND_HOURS_SQL = `
${PERIODIC_MAIL_BASE_CTES}
select r.sent_at, r.time_zone, r.location,
  coalesce(r.opened_at < r.sent_at + interval '${PERIODIC_MAIL_SEND_HOUR_WINDOW} hours', false) as opened,
  coalesce(bool_or(ev.kind = 'reply'), false) as replied,
  coalesce(bool_or(ev.kind in ('visit', 'reply')), false) as returned,
  case when r.opened_at < r.sent_at + interval '${PERIODIC_MAIL_SEND_HOUR_WINDOW} hours' then r.opened_at end as opened_at,
  min(ev.at) filter (where ev.kind = 'reply') as replied_at,
  min(ev.at) filter (where ev.kind in ('visit', 'reply')) as returned_at
from mailed_runs r
left join events ev
  on ev.user_id = r.talent_id
  and ev.at >= r.sent_at and ev.at < r.sent_at + interval '${PERIODIC_MAIL_SEND_HOUR_WINDOW} hours'
where r.sent_at + interval '${PERIODIC_MAIL_SEND_HOUR_WINDOW} hours' <= now()
group by r.id, r.sent_at, r.opened_at, r.time_zone, r.location`;

/**
 * $1·$2: 가입한 기간 [시작, 끝). $3: 제외할 이메일 조각.
 * 그 기간에 가입한 사람의 정기 실행(위와 같은 정의, 취소된 것은 뺀다)을 가입 뒤 경과 일수(24시간 단위)로 나누고,
 * 그 실행이 메일을 보냈는지 센다. 실행은 기간 밖이라도 지금까지 만들어진 것을 모두 본다. 가입자는 지금 몇 일째인지로 세어
 * 화면에서 N일째에 이른 사람을 계산한다.
 * 주기 변경: career_check_in 예약의 interval_days를 고친 완료된 기록 중 값이 실제로 바뀐 것을, 그날 바꾼 사람 수로 센다.
 * 기록에 바꾸기 전 값이 없어서 같은 예약의 직전 변경 값, 없으면 직전 정기 실행 사건의 intervalDays와 비교하고, 둘 다 없으면
 * 바뀐 것으로 본다. 사람의 메시지에서 나온 변경(source_message_id)은 요청으로 따로 센다. 팀이 일괄로 바꾼 것(operator)은 뺀다.
 */
const PERIODIC_MAIL_AFTER_SIGNUP_SQL = `
with
included as materialized (${INCLUDED_USERS_SQL}),
signups as materialized (
  select u.user_id, u.created_at as signed_up_at,
    coalesce(nullif(btrim(u.current_location), ''), nullif(btrim(u.location), ''), '') as location
  from public.talent_users u
  join included using (user_id)
  where u.created_at >= $1::timestamptz and u.created_at < $2::timestamptz
),
all_runs as materialized (
  select r.id, r.talent_id, r.created_at, r.status, s.location,
    floor(extract(epoch from r.created_at - s.signed_up_at) / 86400)::int as day,
    (select (e ->> 'intervalDays')::numeric
      from jsonb_array_elements(r.trigger_payload -> 'sourceEvents') e
      where e ->> 'scheduleKey' = 'career_check_in' limit 1) as interval_days
  from public.opportunity_discovery_run r
  join signups s on s.user_id = r.talent_id
  where r.trigger = 'career_schedule_due'
    and r.created_at >= $1::timestamptz
    and r.trigger_payload -> 'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]'
),
mailed as materialized (
  select distinct m.metadata ->> 'discoveryRunId' as run_id
  from public.career_email_messages m
  join signups s on s.user_id = m.talent_id
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.created_at >= $1::timestamptz and m.metadata ? 'discoveryRunId'
),
mutations as materialized (
  select o.user_id, o.created_at, s.location, s.signed_up_at,
    o.request ->> 'actor' as actor,
    o.request ->> 'source_message_id' is not null as requested,
    (o.request ->> 'interval_days')::numeric as to_days,
    lag((o.request ->> 'interval_days')::numeric) over (partition by o.request ->> 'schedule_id' order by o.created_at) as prev_days
  from public.talent_external_operations o
  join signups s on s.user_id = o.user_id
  join public.talent_agent_schedules sc
    on sc.id = (o.request ->> 'schedule_id')::uuid and sc.schedule_key = 'career_check_in'
  where o.kind = 'career_schedule_mutation'
    and o.status = 'completed'
    and o.request ->> 'interval_days' is not null
    and coalesce(o.request ->> 'execution_environment', 'production') = 'production'
    and o.created_at >= $1::timestamptz
),
changes as (
  select m.user_id, m.location, m.requested,
    floor(extract(epoch from m.created_at - m.signed_up_at) / 86400)::int as day
  from mutations m
  where m.actor <> 'operator'
    and m.to_days is distinct from coalesce(m.prev_days, (
      select r.interval_days from all_runs r
      where r.talent_id = m.user_id and r.created_at <= m.created_at
      order by r.created_at desc limit 1
    ))
)
select runs.location, runs.day, count(*)::int as ran, count(mailed.run_id)::int as mailed,
  0 as signups, 0 as changed, 0 as changed_requested
from all_runs runs left join mailed on mailed.run_id = runs.id::text
where runs.status <> 'cancelled'
group by runs.location, runs.day
union all
select location, floor(extract(epoch from now() - signed_up_at) / 86400)::int, 0, 0, count(*)::int, 0, 0
from signups
group by 1, 2
union all
select location, day, 0, 0, 0, count(distinct user_id)::int, count(distinct user_id) filter (where requested)::int
from changes
group by 1, 2`;

type AfterSignupRow = {
  changed: number;
  changed_requested: number;
  day: number;
  location: string;
  mailed: number;
  ran: number;
  signups: number;
};

type DayRow = {
  cancelled: number;
  unmailed: number;
  unmailed_searched: number;
  day: string;
  location: string;
  mailed: number;
  started: number;
} & Record<string, number | string>;

type SendHourRow = {
  location: string;
  opened: boolean;
  opened_at: Date | string | null;
  replied: boolean;
  replied_at: Date | string | null;
  returned: boolean;
  returned_at: Date | string | null;
  sent_at: Date | string;
  time_zone: string | null;
};

const hourFormats = new Map<string, Intl.DateTimeFormat>();

function localHour(at: Date, timeZone: string) {
  let format = hourFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone });
    hourFormats.set(timeZone, format);
  }
  return Number(format.format(at)) % 24;
}

function memo<T>(compute: (location: string) => T) {
  const cache = new Map<string, T>();
  return (location: string) => {
    if (!cache.has(location)) cache.set(location, compute(location));
    return cache.get(location) as T;
  };
}

const countryOf = memo((location) => countryFromLocation(location) ?? PERIODIC_MAIL_UNKNOWN_COUNTRY);
const locationZoneOf = memo((location) => guessTimeZoneFromLocation(location));

function emptyReaction(): PeriodicMailReaction {
  return { chatted: 0, opened: 0, replied: 0, unsubscribed: 0, visited: 0 };
}

/** 위치별 행을 (날짜, 나라)로 더한다. */
function summarizeDays(rows: DayRow[]) {
  const byKey = new Map<string, PeriodicMailDay>();
  for (const row of rows) {
    const country = countryOf(row.location);
    const key = `${row.day}|${country}`;
    let day = byKey.get(key);
    if (!day) {
      day = {
        cancelled: 0,
        country,
        day: row.day,
        mailed: 0,
        reactions: Object.fromEntries(
          PERIODIC_MAIL_REACTION_WINDOWS.map((window) => [window, emptyReaction()])
        ) as PeriodicMailDay["reactions"],
        started: 0,
        unmailed: 0,
        unmailedSearched: 0,
      };
      byKey.set(key, day);
    }
    day.started += row.started;
    day.cancelled += row.cancelled;
    day.unmailed += row.unmailed;
    day.unmailedSearched += row.unmailed_searched;
    day.mailed += row.mailed;
    for (const window of PERIODIC_MAIL_REACTION_WINDOWS) {
      for (const column of Object.values(REACTION_COLUMNS)) {
        day.reactions[window][column] += Number(row[`${column}_${window}`] ?? 0);
      }
    }
  }
  return Array.from(byKey.values());
}

/** 위치별 행을 (경과일, 나라)로 더한다. */
function summarizeAfterSignup(rows: AfterSignupRow[]) {
  const byKey = new Map<string, PeriodicMailAfterSignupDay>();
  for (const row of rows) {
    const country = countryOf(row.location);
    const key = `${row.day}|${country}`;
    const merged = byKey.get(key) ?? {
      changed: 0,
      changedRequested: 0,
      country,
      day: row.day,
      mailed: 0,
      ran: 0,
      signups: 0,
    };
    merged.changed += row.changed;
    merged.changedRequested += row.changed_requested;
    merged.ran += row.ran;
    merged.mailed += row.mailed;
    merged.signups += row.signups;
    byKey.set(key, merged);
  }
  return Array.from(byKey.values());
}

/** 메일마다 받는 사람 시간대로 발송 시(0~23)와 첫 행동 시를 정해 나라별로 더한다. */
function summarizeSendHours(rows: SendHourRow[]) {
  const hours = new Map<string, PeriodicMailSendHour>();
  const actionHours = new Map<string, PeriodicMailActionHour>();
  const addAction = (country: string, at: Date | string | null, timeZone: string, key: "opened" | "replied" | "returned") => {
    if (!at) return;
    const hour = localHour(new Date(at), timeZone);
    const mapKey = `${country}|${hour}`;
    let bucket = actionHours.get(mapKey);
    if (!bucket) {
      bucket = { country, hour, opened: 0, replied: 0, returned: 0 };
      actionHours.set(mapKey, bucket);
    }
    bucket[key] += 1;
  };
  const zones = new Map<string, PeriodicMailMetricsResponse["sendHourZones"][number]>();
  for (const row of rows) {
    const country = countryOf(row.location);
    let zone = zones.get(country);
    if (!zone) {
      zone = { browser: 0, country, location: 0, unknown: 0 };
      zones.set(country, zone);
    }
    let timeZone = validTimeZone(row.time_zone);
    if (timeZone) {
      zone.browser += 1;
    } else {
      timeZone = locationZoneOf(row.location);
      if (!timeZone) {
        zone.unknown += 1;
        continue;
      }
      zone.location += 1;
    }
    const hour = localHour(new Date(row.sent_at), timeZone);
    const key = `${country}|${hour}`;
    let bucket = hours.get(key);
    if (!bucket) {
      bucket = { country, hour, mailed: 0, opened: 0, replied: 0, returned: 0 };
      hours.set(key, bucket);
    }
    bucket.mailed += 1;
    if (row.opened) bucket.opened += 1;
    if (row.replied) bucket.replied += 1;
    if (row.returned) bucket.returned += 1;
    addAction(country, row.opened_at, timeZone, "opened");
    addAction(country, row.replied_at, timeZone, "replied");
    addAction(country, row.returned_at, timeZone, "returned");
  }
  return {
    actionHours: Array.from(actionHours.values()),
    sendHourZones: Array.from(zones.values()),
    sendHours: Array.from(hours.values()),
  };
}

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
  const parameters = [startIso, endIso, excludedEmails];
  const [rows, sendHourRows, afterSignupRows] = await Promise.all([
    readOnly<DayRow>(PERIODIC_MAIL_DAYS_SQL, parameters),
    readOnly<SendHourRow>(PERIODIC_MAIL_SEND_HOURS_SQL, parameters),
    readOnly<AfterSignupRow>(PERIODIC_MAIL_AFTER_SIGNUP_SQL, parameters),
  ]);
  const days = summarizeDays(rows);
  const countries = new Map<string, { country: string; mailed: number; started: number }>();
  for (const day of days) {
    const country = countries.get(day.country) ?? { country: day.country, mailed: 0, started: 0 };
    country.mailed += day.mailed;
    country.started += day.started;
    countries.set(day.country, country);
  }
  return {
    afterSignup: summarizeAfterSignup(afterSignupRows),
    countries: Array.from(countries.values()).sort((a, b) => b.mailed - a.mailed || b.started - a.started),
    days,
    filters: { from: args.from, to: args.to },
    // 그날 마지막 메일이 나간 뒤 각 시간이 지났는가.
    windowComplete: Object.fromEntries(
      Array.from(new Set(days.map((day) => day.day))).map((day) => [
        day,
        Object.fromEntries(
          PERIODIC_MAIL_REACTION_WINDOWS.map((window) => [
            window,
            kstMidnightMs(day) + DAY_MS + Number(window) * HOUR_MS <= nowMs,
          ])
        ) as Record<PeriodicMailReactionWindow, boolean>,
      ])
    ),
    ...summarizeSendHours(sendHourRows),
  };
}

/**
 * 취소되지 않은 정기 실행마다 보낸 시각(안 보냈으면 null), 시간대 재료, 24시간 안의 열람·방문·답장. 메일을 안 보낸 실행은
 * 끝난 때부터 센다. 24시간이 안 지난 실행도 넣는다. 방문·답장은 위 events와 같은 정의를 실행이 돈 모든 사람에게 쓴다.
 */
const PERIODIC_RUN_REACTIONS_SQL = `
${PERIODIC_MAIL_BASE_CTES},
ran as materialized (
  select runs.id, runs.talent_id, runs.day, runs.location, runs.time_zone, m.sent_at, m.opened_at,
    coalesce(m.sent_at, runs.completed_at, runs.started_at) as since
  from runs left join mailed_runs m on m.id = runs.id
  where runs.status <> 'cancelled'
),
ran_users as materialized (select distinct talent_id as user_id from ran),
activity as materialized (
  select l.user_id, l.created_at as at, 'visit' as kind
  from public.logs l
  join ran_users using (user_id)
  where l.created_at >= $1::timestamptz
    and (l.type = 'login_completed' or left(coalesce(l.type, ''), 7) = 'career_')
    and left(coalesce(l.type, ''), 16) <> 'career_tool_call'
    and coalesce(l.type, '') <> 'career_provider_usage'
  union all
  select e.talent_id, e.occurred_at, 'reply'
  from public.career_email_messages e
  join ran_users on ran_users.user_id = e.talent_id
  where e.direction = 'inbound' and e.mail_type = 'inbound_reply' and e.occurred_at >= $1::timestamptz
)
select ran.day::text as day, ran.sent_at, ran.time_zone, ran.location,
  coalesce(ran.opened_at < ran.sent_at + interval '24 hours', false) as opened,
  coalesce(bool_or(activity.kind = 'visit'), false) as visited,
  coalesce(bool_or(activity.kind = 'reply'), false) as replied
from ran
left join activity
  on activity.user_id = ran.talent_id
  and activity.at >= ran.since and activity.at < ran.since + interval '24 hours'
group by ran.id, ran.day, ran.sent_at, ran.opened_at, ran.time_zone, ran.location`;

/**
 * /ops/update-metrics의 정기 메일 줄: 실행이 만들어진 KST 날짜별 정기 실행과 그 메일. parameters는 위 조회와 같은 $1~$3이다.
 * 현지 시각은 실행이 시작 시간을 정할 때(contactTimeZone)처럼 저장된 시간대, 프로필 위치, 서울 순으로 정한다.
 */
export async function fetchPeriodicMailDays(parameters: unknown[]): Promise<UpdateMetricsPeriodicMailRow[]> {
  const runs = await readOnly<{
    day: string;
    location: string;
    opened: boolean;
    replied: boolean;
    sent_at: Date | string | null;
    time_zone: string | null;
    visited: boolean;
    // The planner expects a handful of runs (the jsonb filter) and reads the activity logs once per person; hash joins
    // read them once. Four days took 50s without this and 6s with it (2026-12-16).
  }>(PERIODIC_RUN_REACTIONS_SQL, parameters, { enable_nestloop: "off" });
  const days = new Map<string, UpdateMetricsPeriodicMailRow>();
  for (const run of runs) {
    let day = days.get(run.day);
    if (!day) {
      day = {
        day: run.day,
        inHours: 0,
        mailed: 0,
        mailReplied: 0,
        mailReturned: 0,
        mailVisited: 0,
        opened: 0,
        ran: 0,
        runReplied: 0,
        runReturned: 0,
        runVisited: 0,
      };
      days.set(run.day, day);
    }
    const returned = run.visited || run.replied;
    day.ran += 1;
    if (run.visited) day.runVisited += 1;
    if (run.replied) day.runReplied += 1;
    if (returned) day.runReturned += 1;
    if (!run.sent_at) continue;
    const zone = validTimeZone(run.time_zone) ?? locationZoneOf(run.location) ?? "Asia/Seoul";
    const hour = localHour(new Date(run.sent_at), zone);
    day.mailed += 1;
    if (hour >= CONTACT_HOURS.from && hour < CONTACT_HOURS.until) day.inHours += 1;
    if (run.opened) day.opened += 1;
    if (run.visited) day.mailVisited += 1;
    if (run.replied) day.mailReplied += 1;
    if (returned) day.mailReturned += 1;
  }
  return Array.from(days.values());
}
