// Read-only SQL behind /ops/metrics/funnel (가입 퍼널). Step definitions are SIGNUP_FUNNEL_STEPS in signupFunnel.ts.
// Parameters: $1 window start, $2 window end (timestamptz), $3 excluded email terms,
// $4 / $5 SUBMITTED_SENTENCE / NOT_SUBMITTED_SENTENCE (talentMetricsOverview.server.ts), application steps only.
// The people and test-only Role rules match /ops/metrics (talentMetricsOverview.sql.ts). Events are read from $1 on:
// a signup's own steps cannot happen before it signed up.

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
