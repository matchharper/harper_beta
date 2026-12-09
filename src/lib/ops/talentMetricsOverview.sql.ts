// Read-only SQL behind the top of /ops/metrics (연결·가입·퍼널·대신 지원·연결 대기).
// Shared parameters: $1 from (KST date), $2 to (KST date), $3 interval (day|week|month), $4 excluded email terms,
// $5 / $6 the sentences that open a browser run's report when it did / did not submit (SUBMITTED_SENTENCE / NOT_SUBMITTED_SENTENCE in talentMetricsOverview.server.ts).
// The period, people and test-only Role rules match get_ops_talent_metrics_*_v1.

const PERIOD_CTES = String.raw`
params as (
  select
    $1::date::timestamp at time zone 'Asia/Seoul' as start_at,
    greatest(
      $1::date::timestamp at time zone 'Asia/Seoul',
      least(($2::date + 1)::timestamp at time zone 'Asia/Seoul', now())
    ) as end_at,
    ($1::date::timestamp at time zone 'Asia/Seoul')
      - (($2::date + 1)::timestamp at time zone 'Asia/Seoul' - $1::date::timestamp at time zone 'Asia/Seoul')
      as comparison_start_at,
    -- 퍼널: the last 7 finished KST days of the period (today is still running).
    least(
      date_trunc('day', now() at time zone 'Asia/Seoul'),
      ($2::date + 1)::timestamp
    ) at time zone 'Asia/Seoul' as funnel_end_at,
    $3::text as unit
),
included_users as materialized (
  select users.user_id, users.created_at
  from public.talent_users users
  where users.deleted_at is null
    and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1
      from unnest(coalesce($4::text[], '{}'::text[])) term(value)
      where nullif(btrim(term.value), '') is not null
        and position(lower(btrim(term.value)) in lower(coalesce(users.email, ''))) > 0
    )
),
test_only_roles as materialized (
  select role.role_id
  from public.company_roles role
  where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
)`;

// 대신 지원: an application Harper carried out for the talent, the unit /ops/gtm-plays #1 counts (applyFunnel.server.ts).
// - 회사 사이트로: one talent and one Role is one application. Its attempts are the browser runs Harper ran to submit
//   for that Role: runs record their mode since 11/18, and earlier ones are the runs a work_effect points to. Since
//   11/23 a run that stopped before submitting releases its work_effect and the retry takes it over, so counting
//   work_effects would drop every attempt before the last. A run not for a Role (a page edit, an upload, a note) is
//   not an application.
// - 회사 메일로: a Gmail send the talent confirmed (a work_effect points to it) that carries a document or the
//   candidate link: an application mail. Inquiries, outreach and test mails have neither.
// A run submitted when its receipt (result.submitted) says yes; runs from before that field (11/19) state the outcome
// in their report's first sentence. A mail submitted when Gmail accepted it.
// An application is confirmed when its first attempt started, submitted when any attempt submitted (finished at the
// first one that did), and in progress while its latest attempt has not ended.
// Needs the included_users and test_only_roles CTEs before it. /ops/update-metrics reuses this so its daily 대신 지원
// counts stay the same as here; each caller passes where its SUBMITTED_SENTENCE / NOT_SUBMITTED_SENTENCE parameters sit.
export function confirmedApplicationCtes(sentence: { notSubmitted: string; submitted: string }) {
  return String.raw`
bound_operations as materialized (
  select (effect.result ->> 'operation_id')::uuid as id
  from public.talent_external_operations effect
  where effect.kind = 'work_effect'
    and effect.result ->> 'operation_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
),
application_attempts as materialized (
  select
    run.user_id,
    run.request -> 'role_refs' ->> 0 as application_key,
    run.created_at as started_at,
    coalesce(run.updated_at, run.created_at) as finished_at,
    run.status,
    -- A run that continues where the browser is has no starting URL; the page it ended on is the site. A closed
    -- browser reopens on about:blank, which is no site.
    (
      select page.url
      from (values (1, btrim(run.request ->> 'url')), (2, btrim(run.result ->> 'url'))) page(rank, url)
      where page.url ~* '^https?://'
      order by page.rank
      limit 1
    ) as url,
    lead.sentence,
    run.status = 'completed' and case
      when lower(btrim(coalesce(run.result ->> 'submitted', ''))) in ('yes', 'no', 'unclear')
        then lower(btrim(run.result ->> 'submitted')) = 'yes'
      else coalesce(lead.sentence, '') ~* ${sentence.submitted} and coalesce(lead.sentence, '') !~* ${sentence.notSubmitted}
    end as submitted
  from public.talent_external_operations run
  join included_users users on users.user_id = run.user_id
  cross join lateral (
    select nullif(btrim(substring(coalesce(run.result ->> 'summary', '') from '^[^.!?。]*[.!?。]?')), '') as sentence
  ) lead
  where run.kind = 'browser_run'
    and jsonb_typeof(run.request -> 'role_refs') = 'array'
    and jsonb_array_length(run.request -> 'role_refs') > 0
    and (run.request ->> 'mode' = 'execute' or run.id in (select id from bound_operations))
    and not exists (
      select 1 from test_only_roles role where role.role_id::text = run.request -> 'role_refs' ->> 0
    )

  union all

  select
    mail.user_id,
    'mail:' || mail.id::text,
    mail.created_at,
    coalesce(mail.updated_at, mail.created_at),
    mail.status,
    null,
    null,
    mail.status = 'succeeded'
  from public.talent_external_operations mail
  join included_users users on users.user_id = mail.user_id
  where mail.kind = 'email_send'
    and mail.id in (select id from bound_operations)
    and (
      (
        jsonb_typeof(mail.request -> 'snapshot' -> 'documents') = 'array'
        and jsonb_array_length(mail.request -> 'snapshot' -> 'documents') > 0
      )
      or exists (
        select 1
        from public.talent_share_links link
        where link.talent_id = mail.user_id
          and strpos(coalesce(mail.request -> 'snapshot' ->> 'body', ''), '/c/' || link.token) > 0
      )
    )
),
applications as materialized (
  select
    attempt.user_id,
    attempt.application_key,
    min(attempt.started_at) as confirmed_at,
    coalesce(
      min(attempt.finished_at) filter (where attempt.submitted),
      max(attempt.finished_at)
    ) as finished_at,
    bool_or(attempt.submitted) as submitted,
    count(*)::int as attempts,
    (array_agg(attempt.status order by attempt.started_at desc))[1] as latest_status,
    (array_agg(attempt.sentence order by attempt.started_at desc))[1] as latest_sentence,
    (array_agg(attempt.url order by attempt.started_at) filter (where attempt.url is not null))[1] as url
  from application_attempts attempt
  group by attempt.user_id, attempt.application_key
)`;
}

// 외부 연결 = a submitted application.
// `submitted` and `notSubmitted` name the query parameters holding SUBMITTED_SENTENCE and NOT_SUBMITTED_SENTENCE.
// Needs the included_users and test_only_roles CTEs before it.
export const applicationCtes = (params: { submitted: string; notSubmitted: string }) =>
  String.raw`${confirmedApplicationCtes(params)},
external_connections as materialized (
  select user_id, finished_at as connected_at
  from applications
  where submitted
),
-- 내부 연결: an introduction contact_company delivered to the company's agent (the first message of the thread).
internal_connections as materialized (
  select contact.id, contact.talent_id as user_id, contact.created_at as connected_at
  from public.agent_contact_messages contact
  join included_users users on users.user_id = contact.talent_id
  where contact.direction = 'to_company'
    and contact.id = contact.root_id
    and coalesce(contact.source ->> 'legacyCorrespondence', '') <> 'true'
    and not exists (select 1 from test_only_roles role where role.role_id = contact.role_id)
),
-- 맡김 clicks: 'Harper와 지원하기' (external) and submitting an internal connection request.
delegation_clicks as materialized (
  select log.user_id, log.created_at, 'external'::text as kind
  from public.logs log
  join included_users users on users.user_id = log.user_id
  where log.type = 'career_click_apply_with_harper'

  union all

  select log.user_id, log.created_at, 'internal'::text
  from public.logs log
  join included_users users on users.user_id = log.user_id
  where log.type = 'career_click_history_submit_internal_connection_acceptance'
)`;
const APPLICATION_CTES = applicationCtes({ submitted: "$5", notSubmitted: "$6" });

/**
 * One row per talent who signed up in the period, the comparison period or the funnel's 7 days, with when they
 * first reached each step. 맡김 also counts a later step (a confirmed application or a delivered introduction):
 * a request made in chat has no click.
 */
export const OVERVIEW_SIGNUPS_SQL = String.raw`
with ${PERIOD_CTES},
${APPLICATION_CTES},
signups as (
  select users.user_id, users.created_at
  from included_users users
  where users.created_at >= least(
      (select comparison_start_at from params),
      (select funnel_end_at - interval '7 days' from params)
    )
    and users.created_at < (select end_at from params)
)
select
  signups.user_id::text as "userId",
  signups.created_at as "signedUpAt",
  date_trunc((select unit from params), signups.created_at at time zone 'Asia/Seoul')::date::text as "bucketStart",
  signups.created_at >= (select start_at from params) as "isCurrent",
  signups.created_at >= (select comparison_start_at from params)
    and signups.created_at < (select start_at from params) as "isComparison",
  signups.created_at >= (select funnel_end_at - interval '7 days' from params)
    and signups.created_at < (select funnel_end_at from params) as "inFunnel",
  steps.first_chat_at as "firstChatAt",
  steps.gmail_at as "gmailAt",
  least(steps.clicked_at, steps.confirmed_at, steps.introduced_at) as "delegatedAt",
  least(steps.submitted_at, steps.introduced_at) as "connectedAt",
  -- 지원하기 opens the apply modal; a 'Harper와 지원하기' click in that modal also means they opened it
  -- (the chat card opens the same modal without logging 지원하기). Harper와 지원하기 also counts an application
  -- Harper started without that click, as when the talent asked in chat.
  least(steps.apply_clicked_at, steps.modal_harper_at, steps.confirmed_at) as "applyClickedAt",
  least(steps.modal_harper_at, steps.confirmed_at) as "applyHarperClickedAt"
from signups
cross join lateral (
  select
    (
      select min(message.created_at)
      from public.talent_messages message
      where message.user_id = signups.user_id
        and message.role = 'user'
        and coalesce(message.message_type, 'chat') = 'chat'
    ) as first_chat_at,
    (
      select min(integration.created_at)
      from public.talent_integrations integration
      where integration.talent_id = signups.user_id
        and integration.provider = 'gmail'
    ) as gmail_at,
    (select min(click.created_at) from delegation_clicks click where click.user_id = signups.user_id) as clicked_at,
    (select min(application.confirmed_at) from applications application where application.user_id = signups.user_id) as confirmed_at,
    (select min(connection.connected_at) from external_connections connection where connection.user_id = signups.user_id) as submitted_at,
    (select min(connection.connected_at) from internal_connections connection where connection.user_id = signups.user_id) as introduced_at,
    (
      select min(log.created_at)
      from public.logs log
      where log.type = 'career_click_history_external_apply'
        and log.user_id = signups.user_id
    ) as apply_clicked_at,
    (
      select min(log.created_at)
      from public.logs log
      where log.type = 'career_click_apply_with_harper'
        and log.user_id = signups.user_id
        and log.meta_data ->> 'source' = 'application_modal'
    ) as modal_harper_at
) steps
order by signups.created_at
`;

/** Per bucket and per period: connections, 대신 지원 clicks, and people with any activity (the DAU activity sources). */
export const OVERVIEW_TREND_SQL = String.raw`
with ${PERIOD_CTES},
${APPLICATION_CTES},
buckets as (
  select
    series.local_start::date as bucket_start,
    greatest((select start_at from params), series.local_start at time zone 'Asia/Seoul') as start_at,
    least(
      (select end_at from params),
      (series.local_start + case (select unit from params)
        when 'day' then interval '1 day'
        when 'week' then interval '7 days'
        else interval '1 month'
      end) at time zone 'Asia/Seoul'
    ) as end_at
  from generate_series(
    date_trunc((select unit from params), (select start_at from params) at time zone 'Asia/Seoul'),
    date_trunc((select unit from params), ((select end_at from params) - interval '1 microsecond') at time zone 'Asia/Seoul'),
    case (select unit from params)
      when 'day' then interval '1 day'
      when 'week' then interval '7 days'
      else interval '1 month'
    end
  ) series(local_start)
  where (select end_at from params) > (select start_at from params)
),
activity as (
  select message.user_id, message.created_at as occurred_at
  from public.talent_messages message
  join included_users users on users.user_id = message.user_id
  where message.role = 'user'
    and message.created_at >= (select comparison_start_at from params)
    and message.created_at < (select end_at from params)

  union all

  select log.user_id, log.created_at
  from public.logs log
  join included_users users on users.user_id = log.user_id
  where (log.type = 'login_completed' or left(coalesce(log.type, ''), 7) = 'career_')
    -- Not the talent's own action: Harper running a tool for them (career_tool_call*), and the cost receipt of an
    -- outside-service call in Harper's own run (career_provider_usage; Shaun 11/22: 하퍼가 남긴 비용 기록은 활동이 아님).
    and left(coalesce(log.type, ''), 16) <> 'career_tool_call'
    and log.type <> 'career_provider_usage'
    and log.created_at >= (select comparison_start_at from params)
    and log.created_at < (select end_at from params)

  union all

  select recommendation.talent_id, event.occurred_at
  from public.talent_opportunity_recommendation recommendation
  join included_users users on users.user_id = recommendation.talent_id
  cross join lateral (
    values (recommendation.viewed_at), (recommendation.clicked_at), (recommendation.feedback_at)
  ) event(occurred_at)
  where event.occurred_at >= (select comparison_start_at from params)
    and event.occurred_at < (select end_at from params)
    and not exists (select 1 from test_only_roles role where role.role_id = recommendation.role_id)
),
activity_days as materialized (
  select distinct user_id, (occurred_at at time zone 'Asia/Seoul')::date as activity_date, occurred_at >= (select start_at from params) as is_current
  from activity
),
connections as (
  select 'external'::text as kind, user_id, connected_at from external_connections
  union all
  select 'internal'::text, user_id, connected_at from internal_connections
),
bucket_rows as (
  select
    bucket.bucket_start,
    bucket.start_at,
    bucket.end_at,
    (select count(*) from connections c where c.kind = 'external' and c.connected_at >= bucket.start_at and c.connected_at < bucket.end_at) as external_connections,
    (select count(*) from connections c where c.kind = 'internal' and c.connected_at >= bucket.start_at and c.connected_at < bucket.end_at) as internal_connections,
    (select count(*) from delegation_clicks click where click.kind = 'external' and click.created_at >= bucket.start_at and click.created_at < bucket.end_at) as apply_delegated,
    (
      select count(distinct day.user_id)
      from activity_days day
      where day.activity_date >= (bucket.start_at at time zone 'Asia/Seoul')::date
        and day.activity_date <= ((bucket.end_at - interval '1 microsecond') at time zone 'Asia/Seoul')::date
    ) as active_talents
  from buckets bucket
),
periods as (
  select
    period.key,
    period.start_at,
    period.end_at,
    (select count(*) from connections c where c.kind = 'external' and c.connected_at >= period.start_at and c.connected_at < period.end_at) as external_connections,
    (select count(*) from connections c where c.kind = 'internal' and c.connected_at >= period.start_at and c.connected_at < period.end_at) as internal_connections,
    (select count(distinct c.user_id) from connections c where c.connected_at >= period.start_at and c.connected_at < period.end_at) as connected_talents,
    (select count(*) from delegation_clicks click where click.kind = 'external' and click.created_at >= period.start_at and click.created_at < period.end_at) as apply_delegated,
    (select count(distinct day.user_id) from activity_days day where day.is_current = (period.key = 'current')) as active_talents
  from (
    select 'current'::text as key, (select start_at from params) as start_at, (select end_at from params) as end_at
    union all
    select 'comparison', (select comparison_start_at from params), (select start_at from params)
  ) period
)
select
  'bucket'::text as "rowType",
  bucket_start::text as "key",
  start_at as "startAt",
  end_at as "endAt",
  external_connections::int as "externalConnections",
  internal_connections::int as "internalConnections",
  null::int as "connectedTalents",
  apply_delegated::int as "applyDelegated",
  active_talents::int as "activeTalents"
from bucket_rows
union all
select
  'period', key, start_at, end_at, external_connections::int, internal_connections::int, connected_talents::int,
  apply_delegated::int, active_talents::int
from periods
`;

/**
 * 대신 지원 confirmed in the period or the comparison period: one row per application, placed at when it finished (its
 * first submission, else its latest attempt), with its site and the opening sentence of its latest attempt's report.
 * The site is where the first attempt opened, else the Role's posting.
 */
export const OVERVIEW_APPLICATIONS_SQL = String.raw`
with ${PERIOD_CTES},
${APPLICATION_CTES}
select
  application.finished_at as "at",
  date_trunc((select unit from params), application.confirmed_at at time zone 'Asia/Seoul')::date::text as "bucketStart",
  application.confirmed_at >= (select start_at from params) as "isCurrent",
  case
    when application.application_key like 'mail:%' then 'Gmail 메일'
    else nullif(lower(regexp_replace(regexp_replace(regexp_replace(
      btrim(coalesce(application.url, role.external_jd_url, '')), '^[a-z][a-z0-9+.-]*://', '', 'i'),
      '^www\.', '', 'i'), '[/:?#].*$', '')), '')
  end as "host",
  application.latest_status as "status",
  case when application.application_key like 'mail:%' then null else application.latest_sentence end as "sentence",
  application.submitted as "submitted",
  application.attempts as "attempts",
  not application.submitted
    and application.latest_status not in ('completed', 'cancelled', 'failed', 'succeeded', 'uncertain')
    as "inProgress"
from applications application
-- A mail's key is not a Role id; the case keeps the cast to the keys that are.
left join public.company_roles role on role.role_id = case
  when application.application_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then application.application_key::uuid
end
where application.confirmed_at >= (select comparison_start_at from params)
  and application.confirmed_at < (select end_at from params)
order by application.confirmed_at
`;

/**
 * 'Harper와 지원하기' from start to submission, one row per person and posting at its first click in the period or
 * the comparison period. A start is a click whose request reached Harper: the user chat it sends (applyRequest)
 * naming the Role within minutes of the click. The company card's 연락하기 logs the same event without a Role, and a
 * hiring post's 'Harper와 연락 준비하기' asks for a message to its author, not an application: neither is one.
 * - replied: Harper finished a reply in that conversation after the request (payload.workCompletedAt), whatever it was.
 * - formReady: a career_form after the click that names the Role (payload.relatedRefs) and asks to approve the
 *   submission. A form records no such field, so its approve button's label (or, without one, its title) decides:
 *   $7 matches a submission, $8 a form that only prepares, asks to sign in, saves answers or sends an inquiry
 *   (APPROVAL_FORM_LABEL / NOT_APPROVAL_FORM_LABEL in talentMetricsOverview.server.ts).
 * - confirmed: after such a form, the talent answered it with anything but its negative action, or Harper started a
 *   submitting run for the Role (a confirmation in chat leaves only the run).
 * - submitted: after such a form, a run for the Role submitted, or an application mail Gmail accepted was sent from
 *   the answer to such a form. A mail names no Role; the form it came from does.
 * Each step counts only when the one before it does.
 */
export const OVERVIEW_APPLY_FUNNEL_SQL = String.raw`
with ${PERIOD_CTES},
${APPLICATION_CTES},
clicks as materialized (
  select distinct on (log.user_id, role.role_id)
    log.user_id,
    role.role_id,
    log.created_at as clicked_at
  from public.logs log
  join included_users users on users.user_id = log.user_id
  join public.company_roles role on role.role_id = case
    when pg_input_is_valid(log.meta_data ->> 'roleId', 'uuid') then (log.meta_data ->> 'roleId')::uuid
  end
  where log.type = 'career_click_apply_with_harper'
    and log.created_at >= (select comparison_start_at from params)
    and log.created_at < (select end_at from params)
    and not (coalesce(role.information, '{}'::jsonb) ? 'hiringPost')
    and not exists (select 1 from test_only_roles test where test.role_id = role.role_id)
  order by log.user_id, role.role_id, log.created_at
),
-- The request is saved right after the click is logged; its mention carries the Role id.
starts as materialized (
  select clicks.user_id, clicks.role_id, request.created_at as started_at, request.conversation_id
  from clicks
  cross join lateral (
    select message.created_at, message.conversation_id
    from public.talent_messages message
    where message.user_id = clicks.user_id
      and message.role = 'user'
      and message.message_type = 'chat'
      and message.created_at >= clicks.clicked_at - interval '1 minute'
      and message.created_at < clicks.clicked_at + interval '5 minutes'
      and strpos(message.content, clicks.role_id::text) > 0
    order by message.created_at
    limit 1
  ) request
),
ready_forms as materialized (
  select starts.user_id, starts.role_id, form.id, form.created_at, form.payload -> 'negative' ->> 'id' as negative_id
  from starts
  join public.talent_messages form
    on form.user_id = starts.user_id
    and form.message_type = 'career_form'
    and form.created_at >= starts.started_at
  cross join lateral (
    select coalesce(nullif(btrim(form.payload -> 'positive' ->> 'label'), ''), form.payload ->> 'title', '') as label
  ) action
  where exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(form.payload -> 'relatedRefs') = 'array' then form.payload -> 'relatedRefs' else '[]'::jsonb end
      ) ref
      where ref ->> 'type' = 'role' and ref ->> 'id' = starts.role_id::text
    )
    and action.label ~* $7
    and action.label !~* $8
),
-- A form answered on its own carries formId; forms answered together list theirs under responses.
answers as materialized (
  select ready.user_id, ready.role_id, answer.id, answer.created_at
  from ready_forms ready
  join public.talent_messages answer
    on answer.user_id = ready.user_id
    and answer.message_type = 'career_form_response'
    and answer.created_at >= ready.created_at
  where (
      answer.payload ->> 'formId' = ready.id::text
      and answer.payload ->> 'actionId' is distinct from ready.negative_id
    )
    or exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(answer.payload -> 'responses') = 'array' then answer.payload -> 'responses' else '[]'::jsonb end
      ) item
      where item ->> 'formId' = ready.id::text
        and item ->> 'actionId' is distinct from ready.negative_id
    )
),
ready_since as (
  select user_id, role_id, min(created_at) as ready_at
  from ready_forms
  group by 1, 2
)
select
  date_trunc((select unit from params), starts.started_at at time zone 'Asia/Seoul')::date::text as "bucketStart",
  starts.started_at >= (select start_at from params) as "isCurrent",
  reply.replied as "replied",
  reply.replied and ready.ready_at is not null as "formReady",
  reply.replied and ready.ready_at is not null and (answered.ok or run.started) as "confirmed",
  reply.replied and ready.ready_at is not null and (answered.ok or run.started) and (run.submitted or mail.submitted)
    as "submitted"
from starts
cross join lateral (
  select exists (
    select 1
    from public.talent_messages reply
    where reply.conversation_id = starts.conversation_id
      and reply.role = 'assistant'
      and reply.message_type = 'chat'
      and reply.created_at > starts.started_at
      and reply.payload ? 'workCompletedAt'
  ) as replied
) reply
left join ready_since ready on ready.user_id = starts.user_id and ready.role_id = starts.role_id
cross join lateral (
  select exists (
    select 1 from answers answer where answer.user_id = starts.user_id and answer.role_id = starts.role_id
  ) as ok
) answered
cross join lateral (
  select
    count(*) > 0 as started,
    coalesce(bool_or(attempt.submitted), false) as submitted
  from application_attempts attempt
  where attempt.user_id = starts.user_id
    and attempt.application_key = starts.role_id::text
    and attempt.started_at >= ready.ready_at
) run
cross join lateral (
  select exists (
    select 1
    from answers answer
    join public.talent_external_operations sent
      on sent.request ->> 'source_message_id' = answer.id::text
      and sent.kind = 'email_send'
    join application_attempts attempt
      on attempt.application_key = 'mail:' || sent.id::text
      and attempt.submitted
    where answer.user_id = starts.user_id and answer.role_id = starts.role_id
  ) as submitted
) mail
order by starts.started_at
`;

/**
 * When each source the overview counts recorded its first row. Before that a count is not zero but unmeasured:
 * 대신 지원 and introductions began with the 11/04 Career inbox, the apply buttons' clicks in October, Gmail
 * connections in September.
 */
export const OVERVIEW_TRACKING_SQL = String.raw`
select
  (select min(effect.created_at) from public.talent_external_operations effect where effect.kind = 'work_effect')
    as "applications",
  (
    select min(contact.created_at)
    from public.agent_contact_messages contact
    where contact.direction = 'to_company'
      and contact.id = contact.root_id
      and coalesce(contact.source ->> 'legacyCorrespondence', '') <> 'true'
  ) as "introductions",
  (select min(log.created_at) from public.logs log where log.type = 'career_click_history_external_apply')
    as "applyClicks",
  (select min(log.created_at) from public.logs log where log.type = 'career_click_apply_with_harper')
    as "harperClicks",
  (select min(integration.created_at) from public.talent_integrations integration where integration.provider = 'gmail')
    as "gmail"
`;

/**
 * 연결 대기 now: talent·internal Role pairs whose latest internal-stage tag is 내부:연결대기 (what /org shows as
 * 연결을 기다리는 후보). since: when the wait began. $1: excluded email terms.
 */
export const OVERVIEW_PENDING_CONNECTIONS_SQL = String.raw`
with included_users as materialized (
  select users.user_id
  from public.talent_users users
  where users.deleted_at is null
    and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1
      from unnest(coalesce($1::text[], '{}'::text[])) term(value)
      where nullif(btrim(term.value), '') is not null
        and position(lower(btrim(term.value)) in lower(coalesce(users.email, ''))) > 0
    )
),
internal_roles as materialized (
  select role.role_id
  from public.company_roles role
  where lower(coalesce(role.source_type, '')) = 'internal'
    and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true'
),
latest_stage as (
  select distinct on (tag.talent_id, tag.opportunity_id)
    tag.talent_id,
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
select talent_id::text as "talentId", since as "since"
from latest_stage
where tag = '내부:연결대기'
`;

export const OVERVIEW_OFFICIAL_JOBS_SQL = String.raw`
select slug, company_name as "companyName", role_title as "roleTitle", coalesce(is_published, false) as "isPublished"
from public.official_jobs
where role_title <> 'internal_internal' and slug <> 'internal-internal'
`;

/** The login_email landing logs of these accounts ($1: normalized emails) in [$2, $3), for signup attribution. */
export const OVERVIEW_ACCOUNT_SIGN_INS_SQL = String.raw`
select
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
  local_id,
  type
from public.landing_logs
where type like 'login_email:%'
  and lower(btrim(split_part(type, ':', 2))) = any($1::text[])
  and created_at >= $2::timestamptz
  and created_at < $3::timestamptz
`;
