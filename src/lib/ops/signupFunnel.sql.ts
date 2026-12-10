// Read-only SQL behind /ops/metrics/funnel (가입 퍼널). Step definitions are SIGNUP_FUNNEL_STEPS in signupFunnel.ts.
// Parameters: $1 window start, $2 window end (timestamptz), $3 excluded email terms,
// $4 / $5 SUBMITTED_SENTENCE / NOT_SUBMITTED_SENTENCE (talentMetricsOverview.server.ts), application steps only.
// The people and test-only Role rules match /ops/metrics (talentMetricsOverview.sql.ts). Events are read from $1 on:
// a signup's own steps cannot happen before it signed up.

import { BOT_USER_AGENT_PATTERN, ONESCREEN_START_STEPS_SQL } from "@/lib/ops/officialJobsConversion";
import { confirmedApplicationCtes } from "@/lib/ops/talentMetricsOverview.sql";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";

/** The chat turns /ops/update-metrics counts (updateMetrics.sql.ts CHAT_MESSAGE_TYPES). */
const CHAT_MESSAGE_TYPES = String.raw`(
  'chat',
  '${TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST}',
  'agent_introduction_action',
  'career_form_response'
)`;

// Only the signups in [$1, $2) are matched against the exclusion terms: matching every account made each of the
// parallel reads spend seconds of database CPU (12/1). included_users is the name confirmedApplicationCtes joins;
// its CTEs group by person, so limiting it to the signups leaves their rows unchanged.
const PEOPLE_CTES = String.raw`
exclusion_terms as materialized (
  select distinct lower(btrim(term.value)) as value
  from unnest(coalesce($3::text[], '{}'::text[])) term(value)
  where nullif(btrim(term.value), '') is not null
),
signups as materialized (
  select users.user_id, users.created_at
  from public.talent_users users
  cross join lateral (select lower(coalesce(users.email, '')) as email) normalized
  where users.deleted_at is null
    and users.created_at >= $1::timestamptz
    and users.created_at < $2::timestamptz
    and split_part(normalized.email, '@', 2) <> 'matchharper.com'
    and not exists (select 1 from exclusion_terms term where position(term.value in normalized.email) > 0)
),
included_users as (
  select signups.user_id, signups.created_at
  from signups
),
test_only_roles as materialized (
  select role.role_id
  from public.company_roles role
  where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
)`;

/** Signups in [$1, $2) only, so the /jobs attribution can start while the step queries run. Takes $1-$3. */
export const SIGNUP_FUNNEL_SIGNUPS_SQL = String.raw`
with ${PEOPLE_CTES}
select signups.user_id::text as "userId", signups.created_at as "signedUpAt"
from signups
`;

/**
 * Signups in [$1, $2) whose signup browser saw the candidate landing (/ logs landing_stats_exposure) before signing up:
 * career_signup_completed carries that browser's landing id (the /ops/update-metrics 랜딩 rule). Takes $1-$3.
 */
export const SIGNUP_FUNNEL_LANDING_SQL = String.raw`
with ${PEOPLE_CTES}
select distinct signups.user_id::text as "userId"
from signups
join public.logs log
  on log.user_id = signups.user_id
  and log.type = 'career_signup_completed'
  and log.created_at >= $1::timestamptz
  and nullif(log.meta_data ->> 'landingLocalId', '') is not null
where exists (
  select 1
  from public.landing_logs landing
  where landing.local_id = log.meta_data ->> 'landingLocalId'
    and landing.type = 'landing_stats_exposure'
    and landing.created_at <= log.created_at
)
`;

/**
 * Browsers that opened a /jobs posting page (job_detail_view) for the first time in [$1, $2), by whether that first
 * posting is tied to one company's Role, and how many of them then started signing up: pressed Talk to Harper
 * (job_apply_click on a posting, the phone's button to the posting card included; jobs_cta_click on the list) or
 * started on the posting card (ONESCREEN_START_STEPS, the /ops/jobs rule; the PC card sits beside the posting without
 * a click). A browser the card opened from another (its Safari button, a copied link: fromVisitor) is that browser's
 * person, not a visitor of its own. Crawlers are left out by the /ops/jobs user-agent rule, and so are members: a
 * browser tied to an account (the user on its /jobs rows, or an address it signed in with) made before its first
 * view, or to a staff or excluded account. Takes $1-$3.
 */
export const SIGNUP_FUNNEL_JOBS_VISITS_SQL = String.raw`
with exclusion_terms as materialized (
  select distinct lower(btrim(term.value)) as value
  from unnest(coalesce($3::text[], '{}'::text[])) term(value)
  where nullif(btrim(term.value), '') is not null
),
jobs_rows as materialized (
  select
    event.anonymous_id,
    event.event_type,
    event.created_at,
    event.job_slug,
    event.user_id,
    event.metadata ->> 'step' as step,
    nullif(event.metadata ->> 'fromVisitor', '') as from_visitor
  from public.official_job_events event
  where event.created_at < $2::timestamptz
    and event.anonymous_id is not null
    and event.event_type in ('job_detail_view', 'job_apply_click', 'jobs_cta_click', 'job_onescreen_step')
    and coalesce(event.user_agent, '') !~* '${BOT_USER_AGENT_PATTERN}'
),
hops as materialized (
  select distinct anonymous_id as alias
  from jobs_rows
  where event_type = 'job_onescreen_step' and from_visitor is not null and from_visitor <> anonymous_id
),
browsers as materialized (
  select *
  from (
    select distinct on (anonymous_id) anonymous_id, created_at as at, job_slug
    from jobs_rows
    where event_type = 'job_detail_view' and job_slug is not null
    order by anonymous_id, created_at
  ) first_view
  where at >= $1::timestamptz
    and not exists (select 1 from hops where hops.alias = first_view.anonymous_id)
),
accounts as materialized (
  select browsers.anonymous_id, users.created_at, lower(coalesce(users.email, '')) as email
  from browsers
  join jobs_rows row on row.anonymous_id = browsers.anonymous_id and pg_input_is_valid(row.user_id, 'uuid')
  join public.talent_users users on users.user_id = row.user_id::uuid
  union
  select browsers.anonymous_id, users.created_at, lower(coalesce(users.email, '')) as email
  from browsers
  join public.landing_logs log on log.local_id = browsers.anonymous_id and log.type like 'login_email:%'
  join public.talent_users users on lower(btrim(users.email)) = lower(btrim(split_part(log.type, ':', 2)))
),
left_out as materialized (
  select distinct accounts.anonymous_id
  from accounts
  join browsers using (anonymous_id)
  where accounts.created_at < browsers.at
    or split_part(accounts.email, '@', 2) = 'matchharper.com'
    or exists (select 1 from exclusion_terms term where position(term.value in accounts.email) > 0)
),
clicks as materialized (
  select browsers.anonymous_id
  from browsers
  join jobs_rows click
    on click.anonymous_id = browsers.anonymous_id
    and (
      click.event_type in ('job_apply_click', 'jobs_cta_click')
      or (click.event_type = 'job_onescreen_step' and click.step in ${ONESCREEN_START_STEPS_SQL})
    )
    and click.created_at >= browsers.at
  group by browsers.anonymous_id
)
select
  job.role_id is not null as "single",
  count(*)::int as "visits",
  count(clicks.anonymous_id)::int as "cta"
from browsers
left join clicks using (anonymous_id)
left join public.official_jobs job on job.slug = browsers.job_slug
where not exists (select 1 from left_out where left_out.anonymous_id = browsers.anonymous_id)
group by 1
`;

/**
 * Browsers that saw the candidate landing (/ logs landing_stats_exposure) in [$1, $2), at their first exposure, with
 * whether they then pressed a start button (click_start*) and the addresses they signed in with (login_email:…). The
 * caller leaves out members (fetchPreSignup): matching the addresses to talent_users here ran 35s, because the
 * landing_logs estimates made the planner rescan talent_users for every browser (12/9). Takes $1-$2.
 */
export const SIGNUP_FUNNEL_LANDING_VISITS_SQL = String.raw`
with visits as materialized (
  select local_id, min(created_at) as at
  from public.landing_logs
  where type = 'landing_stats_exposure'
    and local_id is not null
    and created_at >= $1::timestamptz
    and created_at < $2::timestamptz
  group by local_id
)
select
  visits.at,
  coalesce(bool_or(log.type like 'click_start%' and log.created_at >= visits.at), false) as "started",
  coalesce(
    array_agg(distinct lower(btrim(split_part(log.type, ':', 2)))) filter (where log.type like 'login_email:%'),
    '{}'::text[]
  ) as "emails"
from visits
left join public.landing_logs log
  on log.local_id = visits.local_id
  and (log.type like 'login_email:%' or log.type like 'click_start%')
group by visits.local_id, visits.at
`;

/** When the accounts with these addresses ($1, lowercased) were made. */
export const SIGNUP_FUNNEL_ACCOUNTS_BY_EMAIL_SQL = String.raw`
select lower(btrim(users.email)) as "email", users.created_at as "createdAt"
from public.talent_users users
where lower(btrim(users.email)) = any($1::text[])
`;

/** Which /jobs postings (official_jobs.slug, $1) are tied to one company's Role; the rest recommend several. */
export const SIGNUP_FUNNEL_JOB_ROLES_SQL = String.raw`
select job.slug, job.role_id::text as "roleId"
from public.official_jobs job
where job.slug = any($1::text[])
`;

/*
 * The steps each signup in [$1, $2) reached, as three reads that run side by side: one statement runs its CTEs one
 * after another, and on cold pages each part takes seconds for a quarter of signups (12/1: 15.6s as one statement).
 * Each returns only the signups that reached a step; the signup list itself is SIGNUP_FUNNEL_SIGNUPS_SQL.
 */

/** Onboarding submitted, the apply button clicks and the internal connection request click. Takes $1-$3. */
export const SIGNUP_FUNNEL_LOG_STEPS_SQL = String.raw`
with ${PEOPLE_CTES},
step_logs as materialized (
  select
    log.user_id,
    min(log.created_at) filter (where log.type = 'career_onboarding_submitted') as onboarding_log_at,
    min(log.created_at) filter (
      where log.type in ('career_click_history_external_apply', 'career_click_mobile_history_external_apply')
    ) as apply_modal_at,
    min(log.created_at) filter (
      where log.type = 'career_click_apply_with_harper' and log.meta_data ->> 'source' = 'application_modal'
    ) as apply_harper_at,
    min(log.created_at) filter (
      where log.type = 'career_click_history_submit_internal_connection_acceptance'
    ) as internal_request_click_at
  from public.logs log
  join signups on signups.user_id = log.user_id
  where log.created_at >= $1::timestamptz
    and log.type in (
      'career_onboarding_submitted',
      'career_click_history_external_apply',
      'career_click_mobile_history_external_apply',
      'career_click_apply_with_harper',
      'career_click_history_submit_internal_connection_acceptance'
    )
  group by log.user_id
),
-- The /career/onboarding form submitted: also recorded as the person's profile_submit turn (/ops/career 상단 퍼널의 '제출 완료').
onboarding_messages as materialized (
  select message.user_id, min(message.created_at) as submitted_at
  from public.talent_messages message
  join signups on signups.user_id = message.user_id
  where message.role = 'user'
    and message.message_type = 'profile_submit'
    and message.created_at >= $1::timestamptz
  group by message.user_id
)
select
  signups.user_id::text as "userId",
  least(step_logs.onboarding_log_at, onboarding_messages.submitted_at) as "onboardedAt",
  step_logs.internal_request_click_at as "internalRequestClickAt",
  step_logs.apply_modal_at as "applyModalAt",
  step_logs.apply_harper_at as "applyHarperAt"
from signups
left join step_logs on step_logs.user_id = signups.user_id
left join onboarding_messages on onboarding_messages.user_id = signups.user_id
where step_logs.user_id is not null or onboarding_messages.user_id is not null
`;

/** The 1st and 3rd chat turn and the first introduction request sent from chat. Takes $1-$3. */
export const SIGNUP_FUNNEL_CHATS_SQL = String.raw`
with ${PEOPLE_CTES},
chats as materialized (
  select
    message.user_id,
    (array_agg(message.created_at order by message.created_at))[1] as first_at,
    (array_agg(message.created_at order by message.created_at))[3] as third_at,
    min(message.created_at) filter (where message.message_type = 'agent_introduction_action') as introduction_action_at
  from public.talent_messages message
  join signups on signups.user_id = message.user_id
  where message.role = 'user'
    and message.created_at >= $1::timestamptz
    and coalesce(message.message_type, 'chat') in ${CHAT_MESSAGE_TYPES}
  group by message.user_id
)
select
  chats.user_id::text as "userId",
  chats.first_at as "chat1At",
  chats.third_at as "chat3At",
  chats.introduction_action_at as "introductionActionAt"
from chats
`;

/**
 * Shown an application confirmation form and confirmed an application. Takes $1-$5: $4 / $5 are SUBMITTED_SENTENCE /
 * NOT_SUBMITTED_SENTENCE (talentMetricsOverview.server.ts).
 */
export const SIGNUP_FUNNEL_APPLICATION_STEPS_SQL = String.raw`
with ${PEOPLE_CTES},
${confirmedApplicationCtes({ submitted: "$4", notSubmitted: "$5" })},
-- The forms Harper shows to confirm an application (shareLinks/formGuard.ts): a web application review tied to a
-- browser session, the start form of a delegated application, or an application mail review (the candidate summary
-- link box goes only into those).
confirm_proposals as materialized (
  select message.user_id, min(message.created_at) as proposed_at
  from public.talent_messages message
  join signups on signups.user_id = message.user_id
  where message.role = 'assistant'
    and message.message_type = 'career_form'
    and message.created_at >= $1::timestamptz
    and message.payload ->> 'kind' = 'form'
    and (
      exists (
        select 1
        from jsonb_array_elements(
          case when jsonb_typeof(message.payload -> 'relatedRefs') = 'array' then message.payload -> 'relatedRefs' else '[]'::jsonb end
        ) ref
        where ref ->> 'type' = 'browser_session'
      )
      or exists (
        select 1
        from jsonb_array_elements(
          case when jsonb_typeof(message.payload -> 'items') = 'array' then message.payload -> 'items' else '[]'::jsonb end
        ) item
        where item ->> 'id' in ('submit_scope', 'save_login', 'apply_postings')
          or item ->> 'id' like 'harper_candidate_link%'
          or coalesce(item ->> 'label', '') like '%후보 요약 링크%'
          or coalesce(item ->> 'label', '') ~* 'candidate summary link'
      )
    )
  group by message.user_id
),
confirmations as materialized (
  select application.user_id, min(application.confirmed_at) as confirmed_at
  from applications application
  join signups on signups.user_id = application.user_id
  group by application.user_id
)
select
  signups.user_id::text as "userId",
  confirm_proposals.proposed_at as "confirmProposedAt",
  confirmations.confirmed_at as "confirmedAt"
from signups
left join confirm_proposals on confirm_proposals.user_id = signups.user_id
left join confirmations on confirmations.user_id = signups.user_id
where confirm_proposals.user_id is not null or confirmations.user_id is not null
`;

/**
 * Signups in [$1, $2) with their first internal / external recommendation, view and feedback, and the internal
 * connection requests recorded outside logs and chat (an introduction delivered to the company, an accepted
 * recommendation). Internal: a Role with source_type internal. Test-only Roles are left out. Takes $1-$3 only.
 */
export const SIGNUP_FUNNEL_RECOMMENDATIONS_SQL = String.raw`
with ${PEOPLE_CTES},
-- The internal Roles, read through company_roles_internal_idx: joining every recommendation to its Role row reads a
-- random page of a 10GB table each time (6.5s of 11s for a quarter of signups, 12/1).
internal_roles as materialized (
  select role.role_id
  from public.company_roles role
  where lower(coalesce(role.source_type, '')) = 'internal'
    and role.source_type = 'internal'
),
recommendations as materialized (
  select
    recommendation.talent_id as user_id,
    min(coalesce(recommendation.recommended_at, recommendation.created_at)) filter (where internal.yes) as internal_at,
    min(least(recommendation.viewed_at, recommendation.clicked_at, recommendation.feedback_at)) filter (where internal.yes)
      as internal_viewed_at,
    min(coalesce(recommendation.recommended_at, recommendation.created_at)) filter (where not internal.yes) as external_at,
    min(least(recommendation.viewed_at, recommendation.clicked_at)) filter (where not internal.yes) as external_viewed_at,
    min(recommendation.feedback_at) filter (where not internal.yes and recommendation.feedback is not null)
      as external_feedback_at
  from public.talent_opportunity_recommendation recommendation
  join signups on signups.user_id = recommendation.talent_id
  cross join lateral (
    select exists (select 1 from internal_roles where internal_roles.role_id = recommendation.role_id) as yes
  ) internal
  where not exists (select 1 from test_only_roles test where test.role_id = recommendation.role_id)
  group by recommendation.talent_id
),
internal_requests as materialized (
  select contact.talent_id as user_id, min(contact.created_at) as requested_at
  from public.agent_contact_messages contact
  join signups on signups.user_id = contact.talent_id
  where contact.direction = 'to_company'
    and contact.id = contact.root_id
    and coalesce(contact.source ->> 'legacyCorrespondence', '') <> 'true'
    and not exists (select 1 from test_only_roles role where role.role_id = contact.role_id)
  group by contact.talent_id

  union all

  select progress.talent_id, min(progress.created_at)
  from public.talent_progress progress
  join signups on signups.user_id = progress.talent_id
  where progress.kind = 'candidate_role_recommendation_accepted'
    and progress.created_at >= $1::timestamptz
  group by progress.talent_id
)
select
  signups.user_id::text as "userId",
  recommendations.internal_at as "internalRecommendedAt",
  recommendations.internal_viewed_at as "internalViewedAt",
  (select min(request.requested_at) from internal_requests request where request.user_id = signups.user_id)
    as "internalRequestedAt",
  recommendations.external_at as "externalRecommendedAt",
  recommendations.external_viewed_at as "externalViewedAt",
  recommendations.external_feedback_at as "externalFeedbackAt"
from signups
left join recommendations on recommendations.user_id = signups.user_id
`;
