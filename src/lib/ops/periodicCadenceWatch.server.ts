import "server-only";

import {
  PERIODIC_CADENCE_LOOKBACK_DAYS,
  PERIODIC_CADENCE_WATCH,
  type PeriodicCadenceWatch,
  type PeriodicCadenceWatchKey,
  type PeriodicCadenceWatchPerson,
} from "@/lib/ops/periodicCadenceMetrics";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";

// /ops/metrics/periodic-contact "주기 조절"의 두 경보 지표(PERIODIC_CADENCE_WATCH). 날마다 그날이 끝날 때의 상태로 다시
// 계산한다: 그때까지의 본인 행동, Harper 메일과 열람, 기본 실행 주기 변경 기록. 기본 실행이 켜져 있는지는 지금 예약 상태로 본다.

const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

const CHAT_MESSAGE_TYPES = [
  "chat",
  TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST,
  "agent_introduction_action",
  "career_form_response",
]
  .map((type) => `'${type}'`)
  .join(", ");

/** $1: 제외할 이메일 조각. 기본 실행 예약(career_check_in)이 있는 사람. */
const PEOPLE_CTE = `
people as materialized (
  select distinct on (u.user_id) u.user_id, coalesce(u.name, '') as name, u.created_at as signed_up_at,
    s.id as schedule_id, s.status as schedule_status, s.interval_days, coalesce(t.status, 'active') as setting_status
  from public.talent_users u
  join public.talent_agent_schedules s on s.talent_id = u.user_id and s.schedule_key = 'career_check_in'
  left join public.talent_setting t on t.user_id = u.user_id
  where u.deleted_at is null
    and split_part(lower(coalesce(u.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from unnest($1::text[]) term(value)
      where nullif(btrim(term.value), '') is not null
        and position(lower(btrim(term.value)) in lower(coalesce(u.email, ''))) > 0
    )
  order by u.user_id, s.created_at desc
)`;

const PEOPLE_SQL = `with ${PEOPLE_CTE}
select user_id::text, name, signed_up_at, schedule_status, interval_days, setting_status from people`;

/** $2: 읽기 시작할 때. 방문은 /ops 리텐션의 활동 로그와 같은 정의이고 하루의 처음과 마지막만 남긴다. */
const ACTIONS_SQL = `with ${PEOPLE_CTE}
select l.user_id::text, unnest(array[min(l.created_at), max(l.created_at)]) as at
from public.logs l
join people using (user_id)
where l.created_at >= $2::timestamptz
  and (l.type = 'login_completed' or left(coalesce(l.type, ''), 7) = 'career_')
  and left(coalesce(l.type, ''), 16) <> 'career_tool_call'
  and coalesce(l.type, '') <> 'career_provider_usage'
group by l.user_id, (l.created_at at time zone 'Asia/Seoul')::date
union all
select t.user_id::text, t.created_at
from public.talent_messages t
join people using (user_id)
where t.role = 'user' and t.created_at >= $2::timestamptz
  and coalesce(t.message_type, 'chat') in (${CHAT_MESSAGE_TYPES})
union all
select e.talent_id::text, e.occurred_at
from public.career_email_messages e
join people on people.user_id = e.talent_id
where e.direction = 'inbound' and e.mail_type = 'inbound_reply' and e.occurred_at >= $2::timestamptz`;

/** Harper가 보낸 메일(career_agent)과 처음 연 때(Resend 기록). */
const MAILS_SQL = `with ${PEOPLE_CTE}
select m.talent_id::text as user_id, m.occurred_at as sent_at,
  (m.metadata ->> 'resendFirstOpenedAt')::timestamptz as opened_at
from public.career_email_messages m
join people on people.user_id = m.talent_id
where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
  and m.occurred_at >= $2::timestamptz`;

/**
 * 기본 실행 주기를 바꾼 모든 기록(사람·운영·마이그레이션 포함). Harper가 스스로 바꾼 것(career_agent, 사람 메시지 없음)은
 * 그 정기 실행에서 바꾸기 전 주기와 이유를 읽는다: 이유는 변경 기록의 이유, 없으면 그 실행의 마지막 글, 그것도 없으면 예약 지시문.
 * 바꾸기 전 주기를 모르면 앞 기록에서 잇는다.
 */
const CHANGES_SQL = `with ${PEOPLE_CTE}
select p.user_id::text, o.created_at as at, (o.request ->> 'interval_days')::numeric as to_days, h.by_harper,
  run.from_days,
  case when h.by_harper then coalesce(
    nullif(btrim(o.request ->> 'reason'), ''),
    run.conclusion,
    nullif(btrim(o.request ->> 'instruction'), '')
  ) end as reason
from public.talent_external_operations o
join people p on p.schedule_id = (o.request ->> 'schedule_id')::uuid
cross join lateral (
  select (o.request ->> 'actor' = 'career_agent' and o.request ->> 'source_message_id' is null) as by_harper
) h
left join lateral (
  select nullif(btrim(r.coverage -> 'conclusion' ->> 'text'), '') as conclusion,
    (select (e ->> 'intervalDays')::numeric
      from jsonb_array_elements(r.trigger_payload -> 'sourceEvents') e
      where e ->> 'scheduleKey' = 'career_check_in' limit 1) as from_days
  from public.opportunity_discovery_run r
  where h.by_harper and r.talent_id = p.user_id
    and (r.id::text = o.request ->> 'background_run_id'
      or (o.request ->> 'background_run_id' is null
        and o.created_at >= r.created_at and o.created_at <= coalesce(r.completed_at, r.created_at) + interval '1 minute'))
  order by r.created_at desc limit 1
) run on true
where o.kind = 'career_schedule_mutation'
  and o.status = 'completed'
  and o.request ->> 'interval_days' is not null
  and coalesce(o.request ->> 'execution_environment', 'production') = 'production'
order by p.user_id, o.created_at`;

type PersonRow = {
  interval_days: number | string | null;
  name: string;
  schedule_status: string;
  setting_status: string;
  signed_up_at: Date | string;
  user_id: string;
};
type ActionRow = { at: Date | string; user_id: string };
type MailRow = { opened_at: Date | string | null; sent_at: Date | string; user_id: string };
type ChangeRow = {
  at: Date | string;
  by_harper: boolean;
  from_days: number | string | null;
  reason: string | null;
  to_days: number | string;
  user_id: string;
};

type Change = { at: number; byHarper: boolean; fromDays: number; reason: string | null; toDays: number };
type Person = {
  actions: number[];
  changes: Change[];
  intervalDays: number | null;
  mails: number[];
  name: string;
  on: boolean;
  opens: number[];
  userId: string;
};

const time = (value: Date | string) => new Date(value).getTime();

/** Index of the last value ≤ at in a sorted array, or -1. */
function lastAtOrBefore(values: number[], at: number) {
  let low = 0;
  let high = values.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (values[middle] <= at) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/** How many sorted values fall in (from, to]. */
function countBetween(values: number[], from: number, to: number) {
  return lastAtOrBefore(values, to) - lastAtOrBefore(values, from);
}

function kstMidnightMs(date: string) {
  return Date.parse(`${date}T00:00:00Z`) - KST_OFFSET_MS;
}

function listDays(from: string, to: string) {
  const days: string[] = [];
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= Date.parse(`${to}T00:00:00Z`); at += DAY_MS) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

function state(person: Person, at: number) {
  const { minMails, recentDays, silentDays } = PERIODIC_CADENCE_WATCH;
  // Sign-up is the first action, so nothing before `at` means the person had not joined yet.
  const lastIndex = lastAtOrBefore(person.actions, at);
  if (lastIndex < 0) {
    return { change: null, lastAction: null, overContact: false, recent: false, recentMails: 0, silentNoOpen: false, staleLonger: false };
  }
  const lastAction = person.actions[lastIndex];
  const silent = lastAction < at - silentDays * DAY_MS;
  const noOpens = countBetween(person.opens, at - silentDays * DAY_MS, at) === 0;
  const recentMails = countBetween(person.mails, at - silentDays * DAY_MS, at);
  const changeIndex = person.changes.findLastIndex((change) => change.at <= at);
  const change = changeIndex >= 0 ? person.changes[changeIndex] : null;
  const longer = Boolean(change?.byHarper && change.toDays > change.fromDays);
  const recent = lastAction >= at - recentDays * DAY_MS;
  return {
    change,
    lastAction,
    recentMails,
    silentNoOpen: silent && noOpens,
    overContact: silent && noOpens && recentMails >= minMails,
    recent,
    staleLonger: person.on && longer && recent,
  };
}

export async function fetchPeriodicCadenceWatch(args: {
  excludedEmails: string[];
  from: string;
  to: string;
}): Promise<PeriodicCadenceWatch> {
  const nowMs = Date.now();
  const since = new Date(
    kstMidnightMs(args.from) - Math.max(PERIODIC_CADENCE_LOOKBACK_DAYS, PERIODIC_CADENCE_WATCH.silentDays) * DAY_MS
  ).toISOString();
  const [peopleRows, actionRows, mailRows, changeRows] = await Promise.all([
    readOnly<PersonRow>(PEOPLE_SQL, [args.excludedEmails]),
    readOnly<ActionRow>(ACTIONS_SQL, [args.excludedEmails, since]),
    readOnly<MailRow>(MAILS_SQL, [args.excludedEmails, since]),
    readOnly<ChangeRow>(CHANGES_SQL, [args.excludedEmails]),
  ]);

  const people = new Map<string, Person>();
  for (const row of peopleRows) {
    people.set(row.user_id, {
      actions: [time(row.signed_up_at)],
      changes: [],
      intervalDays: row.interval_days === null ? null : Number(row.interval_days),
      mails: [],
      name: row.name,
      on: row.schedule_status === "active" && row.setting_status !== "stopped",
      opens: [],
      userId: row.user_id,
    });
  }
  for (const row of actionRows) people.get(row.user_id)?.actions.push(time(row.at));
  for (const row of mailRows) {
    const person = people.get(row.user_id);
    if (!person) continue;
    person.mails.push(time(row.sent_at));
    if (row.opened_at) person.opens.push(time(row.opened_at));
  }
  // The run that changed it knows the interval it ran on; otherwise the previous record, and 3 days before any record.
  const previous = new Map<string, number>();
  for (const row of changeRows) {
    const person = people.get(row.user_id);
    const toDays = Number(row.to_days);
    if (!person || !Number.isFinite(toDays)) continue;
    person.changes.push({
      at: time(row.at),
      byHarper: row.by_harper,
      fromDays: row.from_days === null ? (previous.get(row.user_id) ?? 3) : Number(row.from_days),
      reason: row.reason,
      toDays,
    });
    previous.set(row.user_id, toDays);
  }
  for (const person of people.values()) {
    person.actions.sort((a, b) => a - b);
    person.mails.sort((a, b) => a - b);
    person.opens.sort((a, b) => a - b);
  }

  // Harper mail records start at a fixed date, so a full silentDays window of mail exists only after that.
  let firstMailMs = Number.POSITIVE_INFINITY;
  for (const person of people.values()) if (person.mails.length) firstMailMs = Math.min(firstMailMs, person.mails[0]);
  const countableFromMs = firstMailMs + PERIODIC_CADENCE_WATCH.silentDays * DAY_MS;

  const days = listDays(args.from, args.to)
    .map((day) => ({ at: Math.min(kstMidnightMs(day) + DAY_MS, nowMs), day }))
    .filter((item) => kstMidnightMs(item.day) < nowMs)
    .map(({ at, day }) => {
      let overContact = 0;
      let staleLonger = 0;
      for (const person of people.values()) {
        const value = state(person, at);
        if (value.overContact) overContact += 1;
        if (value.staleLonger) staleLonger += 1;
      }
      return { day, overContact: at >= countableFromMs ? overContact : null, staleLonger };
    });

  const lists: Record<PeriodicCadenceWatchKey, PeriodicCadenceWatchPerson[]> = { overContact: [], staleLonger: [] };
  const base: Record<PeriodicCadenceWatchKey, number> = { overContact: 0, staleLonger: 0 };
  for (const person of people.values()) {
    const value = state(person, nowMs);
    if (person.on && value.silentNoOpen) base.overContact += 1;
    if (person.on && value.recent) base.staleLonger += 1;
    if (!value.overContact && !value.staleLonger) continue;
    const openIndex = lastAtOrBefore(person.opens, nowMs);
    const change = value.change;
    const entry: PeriodicCadenceWatchPerson = {
      actedAfterChange: Boolean(change && value.lastAction !== null && value.lastAction > change.at),
      changedAt: null,
      fromDays: null,
      intervalDays: person.intervalDays,
      lastActionAt: value.lastAction === null ? null : new Date(value.lastAction).toISOString(),
      lastOpenAt: openIndex >= 0 ? new Date(person.opens[openIndex]).toISOString() : null,
      name: person.name,
      reason: null,
      recentMails: value.recentMails,
      toDays: null,
      userId: person.userId,
    };
    if (value.overContact) lists.overContact.push(entry);
    if (value.staleLonger && change) {
      lists.staleLonger.push({
        ...entry,
        changedAt: new Date(change.at).toISOString(),
        fromDays: change.fromDays,
        reason: change.reason,
        toDays: change.toDays,
      });
    }
  }
  lists.overContact.sort((a, b) => (a.lastActionAt ?? "").localeCompare(b.lastActionAt ?? ""));
  lists.staleLonger.sort((a, b) => (a.changedAt ?? "").localeCompare(b.changedAt ?? ""));
  return { base, days, people: lists };
}
