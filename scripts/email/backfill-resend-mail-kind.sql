-- resend_email_events.mail_kind 채우기 (한 번, 2026-12-07 승현님 요청 작업).
--
-- 12/7부터 Resend 메일은 mail_kind 태그를 달고 나가고, 웹후크가 그 값을 적는다. 그 전 메일(Resend가 30일 보관해서
-- 11/6부터 있음)과, 배포 직전에 예약돼 태그 없이 나간 메일은 비어 있다. 이 스크립트가 발송 기록으로 종류를 맞춘다.
--   1. career_email_messages(metadata.resendEmailId): mail_type으로. career_agent는 그 실행의 contactScope와 정기 실행
--      여부로 feedbackId.ts careerMailKind와 같은 규칙을 쓴다.
--   2. gtm_mails(provider_message_id): 회사 메일 · 후속 메일 · 첫 메일 · 그 밖.
--   3. gtm_agent_messages(Ashley가 Resend로 보낸 답장): gtm-reply.
--   4. 아무 기록에도 없으면 보낸 주소로: ashley → gtm-other, noreply → auth-code, 그 밖 → service-other.
-- 비어 있는 줄만 채운다. 태그가 있는 줄은 건드리지 않고, 다시 돌려도 같은 결과다.
--
-- 언제: migration 20261207160000을 적용한 뒤 사용이 적은 새벽에. 비어 있는 줄만 채우므로, 배포 전에 돌렸으면 배포 뒤에
--   한 번 더 돌린다(그사이 태그 없이 나간 메일과 배포 직전에 예약된 커리어 메일이 채워진다).
-- 부하(12/7 운영에서 읽기 부분 EXPLAIN): 12/1 하루 0.7초, 버퍼 1.7만 개(대부분 캐시). 30일 전체는 커리어 메일 실행
--   조회가 대부분이다. 한 번에 돌리고, 끝에 종류별로 몇 줄을 채웠는지 보인다.
with sent as (
  select e.email_id, lower(coalesce(e.from_email, '')) as from_email
  from public.resend_email_events e
  where e.type = 'sent' and e.mail_kind is null
),
career as (
  select distinct on (m.metadata->>'resendEmailId')
    m.metadata->>'resendEmailId' as email_id, m.mail_type, m.metadata
  from public.career_email_messages m
  join sent s on s.email_id = (m.metadata->>'resendEmailId')
  where m.direction = 'outbound' and nullif(btrim(m.metadata->>'resendEmailId'), '') is not null
  order by m.metadata->>'resendEmailId', m.occurred_at desc
),
career_kind as (
  select c.email_id,
    case c.mail_type
      when 'career_agent' then case
        when r.scope = 'career_periodic' then 'career-periodic'
        when r.scope in ('external_recommendations', 'career_check_in') and r.periodic then 'career-periodic'
        when r.scope = 'external_recommendations' then 'career-recommend'
        when r.scope = 'career_check_in' then 'career-checkin'
        when r.scope = 'matching' then 'career-matching'
        when r.scope = 'delegated_work' then 'career-delegated'
        else 'career-other' end
      when 'career_reply_completion' then 'career-unseen'
      when 'opportunity_recommendation' then 'career-recommend'
      when 'initial_search_started' then 'career-other'
      when 'auto_reply' then 'reply-auto'
      when 'sign_up_followup_reply' then 'reply-auto'
      when 'crm_broadcast' then 'crm-broadcast'
      when 'onboarding' then 'service-onboarding'
      when 'company_talent_request' then 'service-company-request'
      when 'org_intro' then 'service-notice'
      when 'internal_connection_confirmed' then 'service-notice'
      when 'internal_candidate_role_changed' then 'service-notice'
      else 'service-other'
    end as mail_kind
  from career c
  left join lateral (
    select odr.trigger_payload->>'contactScope' as scope,
      exists (
        select 1
        from jsonb_array_elements(case when jsonb_typeof(odr.trigger_payload->'sourceEvents') = 'array'
          then odr.trigger_payload->'sourceEvents' else '[]'::jsonb end) ev
        where ev->>'sourceKind' = 'schedule'
          and (ev->>'scheduleKey' = 'career_check_in' or ev->'targetRefs'->'periodicMandate' = 'true'::jsonb)
      ) as periodic
    from public.opportunity_discovery_run odr
    where c.mail_type = 'career_agent'
      and odr.id = case when (c.metadata->>'discoveryRunId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then (c.metadata->>'discoveryRunId')::uuid end
  ) r on true
),
gtm_kind as (
  select distinct on (m.provider_message_id) m.provider_message_id as email_id,
    case
      when m.audience = 'company' then 'gtm-company'
      when exists (select 1 from public.gtm_agent_people p where p.followup_mail_id = m.id) then 'gtm-followup'
      when exists (select 1 from public.gtm_agent_people p where p.mail_id = m.id) then 'gtm-first'
      else 'gtm-other'
    end as mail_kind
  from public.gtm_mails m
  join sent s on s.email_id = m.provider_message_id
  where m.provider_message_id is not null
  order by m.provider_message_id, m.created_at desc
),
reply_kind as (
  select distinct a.provider_message_id as email_id, 'gtm-reply'::text as mail_kind
  from public.gtm_agent_messages a
  join sent s on s.email_id = a.provider_message_id
  where a.author = 'ashley' and a.direction = 'outbound' and a.provider_message_id is not null
),
kinds as (
  select s.email_id,
    coalesce(ck.mail_kind, gk.mail_kind, rk.mail_kind,
      case split_part(s.from_email, '@', 1) when 'ashley' then 'gtm-other' when 'noreply' then 'auth-code' else 'service-other' end
    ) as mail_kind
  from sent s
  left join career_kind ck on ck.email_id = s.email_id
  left join gtm_kind gk on gk.email_id = s.email_id
  left join reply_kind rk on rk.email_id = s.email_id
),
updated as (
  update public.resend_email_events e set mail_kind = k.mail_kind
  from kinds k
  where e.email_id = k.email_id and e.mail_kind is null
  returning e.type, e.mail_kind
)
select type, mail_kind, count(*) as rows_filled
from updated
group by 1, 2
order by 1, 3 desc;
