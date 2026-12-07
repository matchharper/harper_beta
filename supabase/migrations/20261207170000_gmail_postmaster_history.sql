-- Gmail 스팸 질문에 DB만으로 답하기 위한 기록 (2026-12-07, 승현님).
-- /ops 메일 현황은 Google Postmaster를 그때그때 읽고 아무것도 남기지 않는다. 그래서 하루 숫자가 나중에 바뀌어도,
-- 지난 값을 다시 보거나 메일 종류와 맞춰 볼 수 없었다. 아래 둘은 크론
-- (src/app/api/internal/email/postmaster-sync, 하루 두 번)이 쓰고, 서버(service role)만 읽고 쓴다.
-- 읽는 법과 해석 기준: docs/agent-guidance/mail-deliverability.md

-- 보내는 도메인마다 Google이 준 하루 값. 날짜는 Google의 날짜(UTC)다.
--   metric: spam_rate · fbl_ids · fbl_spam_rate · delivery_error_rate · delivery_error_count · auth_success_rate
--   key: 지표 안의 구분. spam_rate·delivery_error_count는 '', fbl_spam_rate는 Feedback-ID 값(gtm-first, career, harper…),
--        delivery_error_rate는 '', reject, temp_fail, reject:spammy_content 같은 종류:이유, auth_success_rate는 spf·dkim·dmarc,
--        fbl_ids는 from_header.
--   value가 비어 있는 spam_rate 줄: 그날을 읽었지만 Google이 숫자를 주지 않았다(메일이 적었거나 아직 안 나옴). 0%가 아니다.
--   줄이 아예 없으면 그날을 읽은 적이 없다.
-- 숫자는 나중 읽기에서 숫자가 빠져도 지우지 않는다. Google이 숫자를 바꾸면 바꾸고, 전 숫자는 history에 남긴다.
create table if not exists public.gmail_postmaster_stats (
  domain text not null,
  metric text not null,
  key text not null default '',
  day date not null,
  value double precision,
  -- fbl_ids처럼 목록인 값
  value_list text[],
  -- 이 날을 처음 읽은 때
  first_read_at timestamptz not null default now(),
  -- 지금 숫자를 처음 읽은 때 (숫자가 없으면 비어 있음)
  number_at timestamptz,
  -- 지금 숫자를 마지막으로 다시 확인한 때 (숫자가 없으면, 숫자 없음을 마지막으로 확인한 때)
  read_at timestamptz not null default now(),
  -- Google이 바꾸기 전 숫자들, 오래된 것부터: [{value, value_list, number_at, read_at}] (최대 50개)
  history jsonb not null default '[]'::jsonb,
  primary key (domain, metric, key, day)
);

-- 크론 한 번의 도메인 하나: 어떤 날을 읽었고, 어떤 묶음이 됐고, 왜 안 됐는지.
--   status: ok(모두) · partial(스팸률은 됐고 다른 묶음 일부 실패) · error(스팸률을 못 읽음) · setup(설정 단계가 빠짐)
--   groups: 묶음(spam, delivery, auth, fbl_ids, fbl_rates)마다 {status, rows, requests, error}
create table if not exists public.gmail_postmaster_syncs (
  id bigint generated always as identity primary key,
  domain text not null,
  -- Postmaster를 읽은 Workspace 사용자
  reader text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  from_day date,
  to_day date,
  status text not null,
  groups jsonb not null default '{}'::jsonb,
  rows_written integer not null default 0,
  detail text
);

create index if not exists gmail_postmaster_syncs_domain_started_idx
  on public.gmail_postmaster_syncs (domain, started_at desc);

alter table public.gmail_postmaster_stats enable row level security;
revoke all on public.gmail_postmaster_stats from public, anon, authenticated;
grant all on public.gmail_postmaster_stats to service_role;

alter table public.gmail_postmaster_syncs enable row level security;
revoke all on public.gmail_postmaster_syncs from public, anon, authenticated;
grant all on public.gmail_postmaster_syncs to service_role;

comment on table public.gmail_postmaster_stats is 'Google Postmaster(v2)가 준 보내는 도메인의 하루 값(UTC 날짜): 스팸률, Feedback-ID별 스팸률, 전달 오류, 인증 성공률. 크론이 하루 두 번 최근 14일을 다시 읽는다. value 없는 spam_rate 줄 = 읽었지만 숫자 없음(0% 아님).';
comment on table public.gmail_postmaster_syncs is 'gmail_postmaster_stats를 채운 크론 실행 기록(도메인마다 한 줄): 읽은 날짜, 묶음별 결과, 실패 이유.';

-- 하루(UTC) × 보내는 도메인 × 메일 종류: 보낸 수, Gmail로 보낸 수, 반송·신고 수와 그날 Google 숫자를 한 줄에.
-- 메일 기록: Resend 메일은 resend_email_events(종류는 mail_kind 태그 또는 backfill), Gmail API로 보낸 GTM 메일은
-- gtm_mails, Gmail API로 보낸 Ashley 답장은 gtm_agent_messages. mail_kind가 비어 있는 메일은 보낸 주소로 짐작하고
-- kind_guessed = true로 표시한다(ashley → gtm-other, noreply → auth-code, 그 밖 → service-other).
-- Google 스팸률은 도메인 전체 값이라 종류별로 나눌 수 없다. reports_at_most는 그날 도메인 전체 신고 수의 상한
-- (스팸률 × 그날 Gmail로 보낸 수: Google의 분모는 받은편지함에 들어간, 활동 중인 사용자 메일이라 보낸 수보다 작다).
-- 종류별 값은 Feedback-ID 헤더를 켠 뒤 Google이 준 kind_fbl_spam_rate·stream_fbl_spam_rate뿐이다.
create or replace function public.gmail_daily_by_kind(p_from date, p_to date)
returns table (
  day date,
  domain text,
  stream text,
  mail_kind text,
  kind_guessed boolean,
  sent integer,
  sent_gmail integer,
  bounced integer,
  complained integer,
  domain_sent_gmail integer,
  gmail_share double precision,
  spam_rate double precision,
  spam_rate_state text,
  spam_rate_read_at timestamptz,
  spam_rate_revised boolean,
  reports_at_most double precision,
  kind_fbl_spam_rate double precision,
  stream_fbl_spam_rate double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  with bounds as (
    select (p_from::timestamp at time zone 'UTC') as start_at, ((p_to + 1)::timestamp at time zone 'UTC') as end_at
  ),
  resend as (
    select (s.occurred_at at time zone 'UTC')::date as day,
      lower(split_part(coalesce(s.from_email, ''), '@', 2)) as domain,
      s.mail_kind,
      lower(split_part(coalesce(s.from_email, ''), '@', 1)) as local,
      s.to_domain in ('gmail.com', 'googlemail.com') as gmail,
      exists (select 1 from public.resend_email_events b where b.email_id = s.email_id and b.type = 'bounced') as bounced,
      exists (select 1 from public.resend_email_events c where c.email_id = s.email_id and c.type = 'complained') as complained
    from public.resend_email_events s, bounds
    where s.type = 'sent' and s.occurred_at >= bounds.start_at and s.occurred_at < bounds.end_at
  ),
  -- Gmail API로 보낸 GTM 메일(Resend로 보낸 것은 위 resend에 있다: provider id가 UUID).
  gtm as (
    select (m.created_at at time zone 'UTC')::date as day,
      lower(split_part(btrim(m.from_email), '@', 2)) as domain,
      case
        when m.audience = 'company' then 'gtm-company'
        when exists (select 1 from public.gtm_agent_people p where p.followup_mail_id = m.id) then 'gtm-followup'
        when exists (select 1 from public.gtm_agent_people p where p.mail_id = m.id) then 'gtm-first'
        else 'gtm-other'
      end as mail_kind,
      'ashley'::text as local,
      lower(split_part(btrim(m.to_email), '@', 2)) in ('gmail.com', 'googlemail.com') as gmail,
      m.delivery_status = 'bounced' as bounced,
      m.delivery_status = 'complained' as complained
    from public.gtm_mails m, bounds
    where m.campaign = 'agent' and m.from_email is not null
      and m.provider_message_id is not null
      and m.provider_message_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and m.status in ('sending', 'sent')
      and m.created_at >= bounds.start_at and m.created_at < bounds.end_at
  ),
  -- Gmail API로 보낸 Ashley 답장. 보낸 메일함은 그 대화의 첫 메일과 같다(답장 줄의 from_email은 비어 있다).
  ashley as (
    select (a.occurred_at at time zone 'UTC')::date as day,
      lower(split_part(btrim(coalesce(a.from_email, root.from_email)), '@', 2)) as domain,
      'gtm-reply'::text as mail_kind,
      'ashley'::text as local,
      lower(split_part(btrim(a.counterpart_email), '@', 2)) in ('gmail.com', 'googlemail.com') as gmail,
      false as bounced,
      false as complained
    from public.gtm_agent_messages a
    left join public.gtm_mails root on root.id = a.root_mail_id
    cross join bounds
    where a.author = 'ashley' and a.direction = 'outbound' and a.send_status = 'sent'
      and coalesce(a.from_email, root.from_email) is not null
      and a.provider_message_id is not null
      and a.provider_message_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and a.occurred_at >= bounds.start_at and a.occurred_at < bounds.end_at
  ),
  mails as (
    select r.day, r.domain, r.gmail, r.bounced, r.complained,
      coalesce(r.mail_kind, case r.local when 'ashley' then 'gtm-other' when 'noreply' then 'auth-code' else 'service-other' end) as mail_kind,
      r.mail_kind is null as kind_guessed
    from resend r
    union all
    select g.day, g.domain, g.gmail, g.bounced, g.complained, g.mail_kind, false from gtm g
    union all
    select a.day, a.domain, a.gmail, a.bounced, a.complained, a.mail_kind, false from ashley a
  ),
  counted as (
    select m.day, m.domain, m.mail_kind, bool_or(m.kind_guessed) as kind_guessed,
      count(*)::integer as sent,
      count(*) filter (where m.gmail)::integer as sent_gmail,
      count(*) filter (where m.bounced)::integer as bounced,
      count(*) filter (where m.complained)::integer as complained
    from mails m
    group by m.day, m.domain, m.mail_kind
  ),
  shared as (
    select c.*, (sum(c.sent_gmail) over (partition by c.day, c.domain))::integer as domain_sent_gmail
    from counted c
  )
  select s.day, s.domain, split_part(s.mail_kind, '-', 1) as stream, s.mail_kind, s.kind_guessed,
    s.sent, s.sent_gmail, s.bounced, s.complained, s.domain_sent_gmail,
    case when s.domain_sent_gmail > 0 then s.sent_gmail::double precision / s.domain_sent_gmail end as gmail_share,
    sr.value as spam_rate,
    case when sr.day is null then 'not_read' when sr.value is null then 'no_number' else 'value' end as spam_rate_state,
    sr.read_at as spam_rate_read_at,
    coalesce(jsonb_array_length(sr.history) > 0, false) as spam_rate_revised,
    sr.value * s.domain_sent_gmail as reports_at_most,
    kf.value as kind_fbl_spam_rate,
    sf.value as stream_fbl_spam_rate
  from shared s
  left join public.gmail_postmaster_stats sr
    on sr.domain = s.domain and sr.metric = 'spam_rate' and sr.key = '' and sr.day = s.day
  left join public.gmail_postmaster_stats kf
    on kf.domain = s.domain and kf.metric = 'fbl_spam_rate' and kf.key = s.mail_kind and kf.day = s.day
  left join public.gmail_postmaster_stats sf
    on sf.domain = s.domain and sf.metric = 'fbl_spam_rate' and sf.key = split_part(s.mail_kind, '-', 1) and sf.day = s.day
  order by s.day, s.domain, s.sent_gmail desc, s.mail_kind
$$;

revoke execute on function public.gmail_daily_by_kind(date, date) from public, anon, authenticated;
grant execute on function public.gmail_daily_by_kind(date, date) to service_role;

comment on function public.gmail_daily_by_kind(date, date) is '하루(UTC) × 보내는 도메인 × 메일 종류: 보낸 수·Gmail로 보낸 수·반송·신고와 그날 Google 스팸률(도메인 전체), Feedback-ID 종류별 스팸률. 해석: docs/agent-guidance/mail-deliverability.md';
