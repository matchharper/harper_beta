// Read-only SQL behind /ops/metrics (Talent 지표, 11/25 개선안). Definitions follow the handoff
// "Talent 지표 개선안: 바뀐 것과 이유" (Chris, 11/24), section 정의 통일과 SQL 기준:
// - KST, weeks start on Monday. Internal (@matchharper.com), excluded and deleted accounts are not talents.
// - 활동 = an app action in logs (login, open, click, page view): login_completed or career_*, without Harper's own
//   background records (career_tool_call*, career_provider_usage). The same activity drives 활동 유저 and 리텐션.
// - 외부 연결 = a Gmail send that succeeded, the first per talent and recipient address.
// - 내부 연결 = a talent introduced to a customer company for a Role (an intro mail thread, a connected intro candidate,
//   or a recommendation processed as connected), the first per talent and Role.
// Shared parameters of SERIES / ACTIVITY: $1 from (KST date), $2 to (KST date), $3 unit (day|week|month),
// $4 excluded email terms.

const SCOPE_CTES = String.raw`
params as (
  select
    date_trunc($3::text, $1::date::timestamp) at time zone 'Asia/Seoul' as start_at,
    greatest(
      date_trunc($3::text, $1::date::timestamp) at time zone 'Asia/Seoul',
      least(($2::date + 1)::timestamp at time zone 'Asia/Seoul', now())
    ) as end_at,
    $3::text as unit,
    case $3::text when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end as step
),
buckets as (
  select
    series.local_start::date as bucket_start,
    series.local_start at time zone 'Asia/Seoul' as start_at,
    least(params.end_at, (series.local_start + params.step) at time zone 'Asia/Seoul') as end_at,
    (series.local_start + params.step) at time zone 'Asia/Seoul' > params.end_at as partial
  from params
  cross join lateral generate_series(
    params.start_at at time zone 'Asia/Seoul',
    (params.end_at - interval '1 microsecond') at time zone 'Asia/Seoul',
    params.step
  ) series(local_start)
  where params.end_at > params.start_at
),
excluded_terms as (
  select lower(btrim(term.value)) as term
  from unnest(coalesce($4::text[], '{}'::text[])) term(value)
  where nullif(btrim(term.value), '') is not null
),
included_users as materialized (
  select users.user_id, users.created_at
  from public.talent_users users
  where users.deleted_at is null
    and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from excluded_terms where position(excluded_terms.term in lower(coalesce(users.email, ''))) > 0
    )
),
test_only_roles as materialized (
  select role.role_id
  from public.company_roles role
  where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
)`;

/** One row per bucket of the period: connections, signups and their early steps, feedback, replies, deletions. */
export const TALENT_HEALTH_SERIES_SQL = String.raw`
with ${SCOPE_CTES},
signups as materialized (
  select
    users.user_id,
    users.created_at,
    (
      select min(message.created_at)
      from public.talent_messages message
      where message.user_id = users.user_id
        and message.role = 'user'
        and coalesce(message.message_type, 'chat') = 'chat'
    ) as first_chat_at,
    (
      select min(integration.created_at)
      from public.talent_integrations integration
      where integration.talent_id = users.user_id
        and integration.provider = 'gmail'
    ) as gmail_at,
    -- 맡김: 'Harper와 지원하기' on an external opportunity, or a connection request for an internal one.
    least(
      (
        select min(log.created_at)
        from public.logs log
        where log.type in ('career_click_apply_with_harper', 'career_click_history_submit_internal_connection_acceptance')
          and log.user_id = users.user_id
      ),
      (
        select min(contact.created_at)
        from public.agent_contact_messages contact
        where contact.talent_id = users.user_id
          and contact.direction = 'to_company'
          and contact.id = contact.root_id
          and coalesce(contact.source ->> 'legacyCorrespondence', '') <> 'true'
      )
    ) as delegated_at
  from included_users users
  where users.created_at >= (select start_at from params)
    and users.created_at < (select end_at from params)
),
external_connections as materialized (
  select distinct on (mail.user_id, recipient.address) mail.user_id, mail.created_at as connected_at
  from public.talent_external_operations mail
  join included_users users on users.user_id = mail.user_id
  cross join lateral (
    select lower(btrim(mail.request -> 'snapshot' -> 'to' ->> 0)) as address
  ) recipient
  where mail.kind = 'email_send'
    and mail.status = 'succeeded'
    and coalesce(recipient.address, '') <> ''
  order by mail.user_id, recipient.address, mail.created_at
),
internal_events as (
  select thread.talent_id, thread.role_id, thread.created_at as connected_at
  from public.org_intro_email_threads thread
  union all
  select candidate.talent_id, candidate.role_id, candidate.connected_at
  from public.company_intro_candidates candidate
  where candidate.connected_at is not null
  union all
  select recommendation.talent_id, recommendation.role_id, recommendation.updated_at
  from public.talent_opportunity_recommendation recommendation
  where recommendation.processed_stage = 'connected'
),
internal_connections as materialized (
  select event.talent_id as user_id, min(event.connected_at) as connected_at
  from internal_events event
  join included_users users on users.user_id = event.talent_id
  where not exists (select 1 from test_only_roles role where role.role_id = event.role_id)
  group by event.talent_id, event.role_id
),
feedback as materialized (
  select recommendation.feedback, recommendation.feedback_at
  from public.talent_opportunity_recommendation recommendation
  join included_users users on users.user_id = recommendation.talent_id
  where recommendation.feedback in ('like', 'dislike')
    and recommendation.feedback_at >= (select start_at from params)
    and recommendation.feedback_at < (select end_at from params)
    and not exists (select 1 from test_only_roles role where role.role_id = recommendation.role_id)
),
deletions as materialized (
  select users.deleted_at
  from public.talent_users users
  where users.deleted_at >= (select start_at from params)
    and users.deleted_at < (select end_at from params)
    and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from excluded_terms where position(excluded_terms.term in lower(coalesce(users.email, ''))) > 0
    )
),
-- 답까지 걸린 시간 (11/24 팀 정의): a user message and the first agent reply (chat or form) after it in the
-- conversation. The window runs newest first so each row's frame is everything after it.
conversation_messages as materialized (
  select message.conversation_id, message.id, message.user_id, message.role, message.created_at
  from public.talent_messages message
  where message.created_at >= (select start_at from params)
    and (
      (message.role = 'assistant' and message.message_type in ('chat', 'career_form'))
      or (
        message.role = 'user'
        and message.message_type in (
          'chat', 'career_form_response', 'opportunity_feedback_note', 'profile_submit',
          'open_position_recommendation_request', 'agent_introduction_action'
        )
      )
    )
),
replies as materialized (
  select timed.created_at, extract(epoch from timed.reply_at - timed.created_at)::float8 as wait_seconds
  from (
    select
      message.user_id,
      message.role,
      message.created_at,
      min(case when message.role = 'assistant' then message.created_at end) over (
        partition by message.conversation_id
        order by message.created_at desc, message.id desc
        rows between unbounded preceding and 1 preceding
      ) as reply_at
    from conversation_messages message
  ) timed
  join included_users users on users.user_id = timed.user_id
  where timed.role = 'user'
    and timed.created_at < (select end_at from params)
)
select
  bucket.bucket_start::text as "bucketStart",
  bucket.partial as "partial",
  (select count(*) from external_connections c where c.connected_at >= bucket.start_at and c.connected_at < bucket.end_at)::int
    as "externalConnections",
  (select count(*) from internal_connections c where c.connected_at >= bucket.start_at and c.connected_at < bucket.end_at)::int
    as "internalConnections",
  signup.signups,
  signup.first_chat_base as "firstChatBase",
  signup.first_chat_hits as "firstChatHits",
  signup.gmail_base as "gmailBase",
  signup.gmail_hits as "gmailHits",
  signup.delegated_base as "delegatedBase",
  signup.delegated_hits as "delegatedHits",
  (select count(*) from feedback f where f.feedback = 'like' and f.feedback_at >= bucket.start_at and f.feedback_at < bucket.end_at)::int
    as "likes",
  (select count(*) from feedback f where f.feedback_at >= bucket.start_at and f.feedback_at < bucket.end_at)::int
    as "feedbacks",
  (select count(*) from deletions d where d.deleted_at >= bucket.start_at and d.deleted_at < bucket.end_at)::int
    as "deletions",
  reply.messages as "userMessages",
  reply.slow as "slowReplies",
  reply.p50 as "replyP50Seconds",
  reply.p90 as "replyP90Seconds",
  reply.average as "replyAverageSeconds"
from buckets bucket
cross join lateral (
  select
    count(*)::int as signups,
    count(*) filter (where s.created_at + interval '24 hours' <= now())::int as first_chat_base,
    count(*) filter (
      where s.created_at + interval '24 hours' <= now() and s.first_chat_at < s.created_at + interval '24 hours'
    )::int as first_chat_hits,
    count(*) filter (where s.created_at + interval '7 days' <= now())::int as gmail_base,
    count(*) filter (where s.created_at + interval '7 days' <= now() and s.gmail_at < s.created_at + interval '7 days')::int
      as gmail_hits,
    count(*) filter (where s.created_at + interval '3 days' <= now())::int as delegated_base,
    count(*) filter (
      where s.created_at + interval '3 days' <= now() and s.delegated_at < s.created_at + interval '3 days'
    )::int as delegated_hits
  from signups s
  where s.created_at >= bucket.start_at and s.created_at < bucket.end_at
) signup
cross join lateral (
  select
    count(*)::int as messages,
    count(*) filter (where r.wait_seconds is null or r.wait_seconds > 180)::int as slow,
    percentile_cont(0.5) within group (order by r.wait_seconds) filter (where r.wait_seconds is not null) as p50,
    percentile_cont(0.9) within group (order by r.wait_seconds) filter (where r.wait_seconds is not null) as p90,
    avg(r.wait_seconds) as average
  from replies r
  where r.created_at >= bucket.start_at and r.created_at < bucket.end_at
) reply
order by bucket.bucket_start
`;

/**
 * Active talents per bucket, and the signup cohorts' retention: the 8 signup weeks (W0–W7) and 4 signup months
 * (M0–M3) before the current one, and by day (D0–D28) the 5 signup weeks before the current one. A cell is complete
 * once its whole window has passed.
 */
export const TALENT_HEALTH_ACTIVITY_SQL = String.raw`
with ${SCOPE_CTES},
anchors as (
  select
    (params.end_at at time zone 'Asia/Seoul') as end_local,
    date_trunc('week', (params.end_at - interval '1 microsecond') at time zone 'Asia/Seoul') as current_week,
    date_trunc('month', (params.end_at - interval '1 microsecond') at time zone 'Asia/Seoul') as current_month
  from params
),
cohort_members as materialized (
  select 'week'::text as kind, users.user_id, date_trunc('week', users.created_at at time zone 'Asia/Seoul')::date as cohort_start,
    (users.created_at at time zone 'Asia/Seoul')::date as signup_date
  from included_users users, anchors
  where users.created_at >= (anchors.current_week - interval '8 weeks') at time zone 'Asia/Seoul'
    and users.created_at < anchors.current_week at time zone 'Asia/Seoul'
  union all
  select 'day', users.user_id, date_trunc('week', users.created_at at time zone 'Asia/Seoul')::date,
    (users.created_at at time zone 'Asia/Seoul')::date
  from included_users users, anchors
  where users.created_at >= (anchors.current_week - interval '5 weeks') at time zone 'Asia/Seoul'
    and users.created_at < anchors.current_week at time zone 'Asia/Seoul'
  union all
  select 'month', users.user_id, date_trunc('month', users.created_at at time zone 'Asia/Seoul')::date,
    (users.created_at at time zone 'Asia/Seoul')::date
  from included_users users, anchors
  where users.created_at >= (anchors.current_month - interval '4 months') at time zone 'Asia/Seoul'
    and users.created_at < anchors.current_month at time zone 'Asia/Seoul'
),
activity_days as materialized (
  select distinct log.user_id, (log.created_at at time zone 'Asia/Seoul')::date as activity_date
  from public.logs log
  join included_users users on users.user_id = log.user_id
  where (log.type = 'login_completed' or left(coalesce(log.type, ''), 7) = 'career_')
    and left(coalesce(log.type, ''), 16) <> 'career_tool_call'
    and log.type <> 'career_provider_usage'
    and log.created_at >= least(
      (select start_at from params),
      (select (current_month - interval '4 months') at time zone 'Asia/Seoul' from anchors),
      (select (current_week - interval '8 weeks') at time zone 'Asia/Seoul' from anchors)
    )
    and log.created_at < (select end_at from params)
),
cells as (
  select 'week'::text as kind, offsets.k from generate_series(0, 7) offsets(k)
  union all
  select 'month', offsets.k from generate_series(0, 3) offsets(k)
  union all
  select 'day', offsets.k from unnest(array[0, 1, 2, 3, 7, 14, 21, 28]) offsets(k)
),
cohort_sizes as (
  select kind, cohort_start, count(*)::int as size, max(signup_date) as last_signup_date
  from cohort_members
  group by kind, cohort_start
),
cohort_active as (
  select member.kind, member.cohort_start, offsets.k, count(distinct member.user_id)::int as active
  from cohort_members member
  join activity_days day on day.user_id = member.user_id
  cross join lateral (
    select case member.kind
      when 'week' then (day.activity_date - member.cohort_start) / 7
      when 'day' then day.activity_date - member.signup_date
      else (
        (extract(year from day.activity_date) - extract(year from member.cohort_start)) * 12
        + extract(month from day.activity_date) - extract(month from member.cohort_start)
      )::int
    end as k
  ) offsets
  where day.activity_date >= member.signup_date
  group by member.kind, member.cohort_start, offsets.k
)
select
  'bucket'::text as "rowType",
  bucket.bucket_start::text as "key",
  null::text as "kind",
  null::int as "offset",
  null::int as "size",
  (
    select count(distinct day.user_id)
    from activity_days day
    where day.activity_date >= (bucket.start_at at time zone 'Asia/Seoul')::date
      and day.activity_date <= ((bucket.end_at - interval '1 microsecond') at time zone 'Asia/Seoul')::date
  )::int as "active",
  null::boolean as "complete"
from buckets bucket
union all
select
  'cohort',
  size.cohort_start::text,
  size.kind,
  cell.k,
  size.size,
  coalesce(active.active, 0),
  (
    case size.kind
      when 'week' then (size.cohort_start + (cell.k + 1) * 7)::timestamp
      when 'day' then (size.last_signup_date + cell.k + 1)::timestamp
      else size.cohort_start::timestamp + make_interval(months => cell.k + 1)
    end
  ) <= (select end_local from anchors)
from cohort_sizes size
join cells cell on cell.kind = size.kind
left join cohort_active active
  on active.kind = size.kind and active.cohort_start = size.cohort_start and active.k = cell.k
`;

/**
 * 대신 지원 of the last 7 days, one row per application (a talent and a Role Harper submitted on the company site
 * for them): whether any attempt submitted, and the latest attempt's state and what it needed. $1 excluded terms.
 */
export const TALENT_HEALTH_APPLICATIONS_SQL = String.raw`
with excluded_terms as (
  select lower(btrim(term.value)) as term
  from unnest(coalesce($1::text[], '{}'::text[])) term(value)
  where nullif(btrim(term.value), '') is not null
),
included_users as materialized (
  select users.user_id
  from public.talent_users users
  where users.deleted_at is null
    and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from excluded_terms where position(excluded_terms.term in lower(coalesce(users.email, ''))) > 0
    )
),
attempts as (
  select
    run.user_id,
    run.request -> 'role_refs' ->> 0 as role_key,
    run.created_at,
    run.status,
    lower(btrim(coalesce(run.result ->> 'submitted', ''))) as submitted,
    nullif(btrim(coalesce(run.result ->> 'verificationCode', '')), '') is not null as needs_code,
    coalesce(run.result ->> 'needsUser', '') = 'true' as needs_user
  from public.talent_external_operations run
  join included_users users on users.user_id = run.user_id
  where run.kind = 'browser_run'
    and run.request ->> 'mode' = 'execute'
    and jsonb_typeof(run.request -> 'role_refs') = 'array'
    and jsonb_array_length(run.request -> 'role_refs') > 0
    and not exists (
      select 1
      from public.company_roles role
      where role.role_id::text = run.request -> 'role_refs' ->> 0
        and lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
    )
)
select
  bool_or(attempt.status = 'completed' and attempt.submitted = 'yes') as "submitted",
  (array_agg(attempt.status order by attempt.created_at desc))[1] as "latestStatus",
  (array_agg(attempt.submitted order by attempt.created_at desc))[1] as "latestSubmitted",
  (array_agg(attempt.needs_code order by attempt.created_at desc))[1] as "latestNeedsCode",
  (array_agg(attempt.needs_user order by attempt.created_at desc))[1] as "latestNeedsUser"
from attempts attempt
group by attempt.user_id, attempt.role_key
having min(attempt.created_at) >= now() - interval '7 days'
`;

/**
 * Connection requests waiting now: talent·internal Role pairs whose latest internal-stage tag is 내부:연결대기, and
 * since when. Wonderful and Sierra are left out. $1 excluded terms.
 */
export const TALENT_HEALTH_PENDING_SQL = String.raw`
with excluded_terms as (
  select lower(btrim(term.value)) as term
  from unnest(coalesce($1::text[], '{}'::text[])) term(value)
  where nullif(btrim(term.value), '') is not null
),
included_users as materialized (
  select users.user_id
  from public.talent_users users
  where users.deleted_at is null
    and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1 from excluded_terms where position(excluded_terms.term in lower(coalesce(users.email, ''))) > 0
    )
),
internal_roles as materialized (
  select role.role_id
  from public.company_roles role
  left join public.company_workspace workspace on workspace.company_workspace_id = role.company_workspace_id
  where lower(coalesce(role.source_type, '')) = 'internal'
    and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true'
    and lower(btrim(coalesce(workspace.company_name, ''))) not in ('wonderful', 'sierra')
),
latest_stage as (
  select distinct on (tag.talent_id, tag.opportunity_id)
    regexp_replace(tag.tag, '\s+', '', 'g') as tag,
    coalesce(tag.updated_at, tag.created_at) as since
  from public.talent_opportunity_tag tag
  join included_users users on users.user_id = tag.talent_id
  join internal_roles role on role.role_id = tag.opportunity_id
  where regexp_replace(tag.tag, '\s+', '', 'g') in (
      '내부:수락', '내부:아카이브', '내부:최종오퍼', '내부:보류', '내부:연결대기',
      '내부:프로세스중단', '내부:거절', '내부:추천', '내부:연결됨'
    )
    or regexp_replace(tag.tag, '\s+', '', 'g') like '내부단계:%'
  order by tag.talent_id, tag.opportunity_id, tag.updated_at desc nulls last, tag.created_at desc, tag.id desc
)
select since as "since"
from latest_stage
where tag = '내부:연결대기'
`;
