import "server-only";

import { listTestTalentAccountEmails } from "@/lib/testAccounts";
import type { PeriodicContactMixResponse, PeriodicContactMixRow } from "@/lib/ops/periodicContactMix";
import { readOnly } from "@/lib/ops/talentMetricsOverview.server";

const DAY_MS = 24 * 60 * 60 * 1_000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1_000;

/**
 * $1·$2: 메일이 나간 기간 [시작, 끝). $3: 제외할 이메일 조각(팀·테스트 계정 기준은 정기 메일 지표와 같다).
 * 깨움: 실행 사건(trigger_payload.sourceEvents)의 종류. 기본 주기는 예약 키 career_check_in으로, 나머지는 sourceKind로
 * 읽고, 사건이 없는 실행(가입 직후, 못 본 답장 등)은 trigger를 쓴다.
 * 내용: 새 런타임은 추천에 실행 ID를 남기지 않으므로, 실행이 만들어진 뒤부터 메일이 나가기 전까지 그 사람에게 올라간
 * 추천(recommended_at)을 그 메일의 추천으로 본다. 같은 시간에 채팅에서 올린 추천도 함께 잡힐 수 있다.
 */
const PERIODIC_CONTACT_MIX_SQL = `
with
included as materialized (
  select u.user_id
  from public.talent_users u
  where u.deleted_at is null
    and split_part(lower(coalesce(u.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from unnest($3::text[]) term(value)
      where nullif(btrim(term.value), '') is not null
        and position(lower(btrim(term.value)) in lower(coalesce(u.email, ''))) > 0
    )
),
mails as materialized (
  select m.id, m.talent_id, m.occurred_at, r.created_at as run_at, r.trigger,
    case when jsonb_typeof(r.trigger_payload -> 'sourceEvents') = 'array'
      then r.trigger_payload -> 'sourceEvents' else '[]'::jsonb end as events
  from public.career_email_messages m
  join included on included.user_id = m.talent_id
  join public.opportunity_discovery_run r on r.id::text = m.metadata ->> 'discoveryRunId'
  where m.direction = 'outbound' and m.mail_type = 'career_agent' and m.status = 'sent'
    and m.occurred_at >= $1::timestamptz and m.occurred_at < $2::timestamptz
),
tagged as (
  select
    (mails.occurred_at at time zone 'Asia/Seoul')::date::text as day,
    coalesce(
      (select array_agg(distinct kind order by kind)
       from (
         select case when e ->> 'scheduleKey' = 'career_check_in' then 'career_check_in'
           else coalesce(e ->> 'sourceKind', e ->> 'kind', e ->> 'scheduleKey') end as kind
         from jsonb_array_elements(mails.events) e
       ) k
       where kind is not null),
      array[coalesce(mails.trigger, 'unknown')]
    ) as wake,
    coalesce(
      (select array_agg(distinct o.opportunity_type order by o.opportunity_type)
       from public.talent_opportunity_recommendation o
       where o.talent_id = mails.talent_id and o.opportunity_type is not null
         and o.recommended_at >= mails.run_at and o.recommended_at <= mails.occurred_at),
      '{}'::text[]
    ) as content
  from mails
)
select day, wake, content, count(*)::int as mails
from tagged
group by day, wake, content
order by day`;

function kstMidnightMs(day: string) {
  return Date.parse(`${day}T00:00:00Z`) - KST_OFFSET_MS;
}

export async function fetchPeriodicContactMix(args: {
  excludedEmails?: string[];
  from: string;
  to: string;
}): Promise<PeriodicContactMixResponse> {
  const excludedEmails = Array.from(
    new Set(
      [...(args.excludedEmails ?? []), ...(await listTestTalentAccountEmails())]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
  ).sort();
  const startIso = new Date(kstMidnightMs(args.from)).toISOString();
  const endIso = new Date(Math.min(kstMidnightMs(args.to) + DAY_MS, Date.now())).toISOString();
  const rows = await readOnly<PeriodicContactMixRow>(PERIODIC_CONTACT_MIX_SQL, [startIso, endIso, excludedEmails]);
  return {
    rows: rows.map((row) => ({ ...row, mails: Number(row.mails) })),
    filters: { from: args.from, to: args.to },
  };
}
