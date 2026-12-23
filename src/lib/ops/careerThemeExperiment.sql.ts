// Read-only SQL behind the /ops A/B card of the Career theme test (lib/ops/careerThemeExperiment.ts), which has ended:
// one row per new account that reached the workspace in the test, with its half and when it first did each counted
// thing. Everyone has seen theme B since the end, so what the A half did after it counts for A here all the same.
//
// $1 excluded email terms (text[]), $2 CAREER_THEME_AB_START, $3 / $4 SUBMITTED_SENTENCE / NOT_SUBMITTED_SENTENCE
// (talentMetricsOverview.server.ts) for confirmed applications, $5 the first round counted.
//
// - Who is in it: accounts with career_theme_ab_exposure rows (the workspace logged one when it opened for them), made at
//   or after the first such row anywhere. That first row is the deploy, so an account made between the planned start
//   and the deploy, which saw theme A first, is left out. An account seen in both halves is left out. Counting from a
//   later round reads only that round's rows, so it starts at that round's own deploy.
// - Every counted thing is a fact both themes record the same way (no click log, which differs between the themes):
//   visits (career_app_opened), chat turns, recommendation views and feedback, connection requests, confirmed
//   applications. Each counts from the person's first exposure on.
// - Staff (matchharper.com) and the caller's exclusion terms are left out, as on /ops/metrics.

import { confirmedApplicationCtes } from "@/lib/ops/talentMetricsOverview.sql";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";

export const CAREER_THEME_AB_SQL = String.raw`
with exclusion_terms as materialized (
  select distinct lower(btrim(term.value)) as value
  from unnest(coalesce($1::text[], '{}'::text[])) term(value)
  where nullif(btrim(term.value), '') is not null
),
exposures as materialized (
  select
    log.user_id,
    min(log.created_at) as first_at,
    min(log.meta_data ->> 'arm') as arm,
    count(distinct log.meta_data ->> 'arm') as arms
  from public.logs log
  where log.type = 'career_theme_ab_exposure'
    and log.created_at >= $2::timestamptz
    and coalesce((log.meta_data ->> 'round')::int, 1) >= $5::int
    and log.user_id is not null
  group by log.user_id
),
started as (
  select min(exposures.first_at) as at from exposures
),
signups as materialized (
  select users.user_id, users.created_at, exposures.first_at, exposures.arm
  from exposures
  join public.talent_users users on users.user_id = exposures.user_id
  cross join started
  cross join lateral (select lower(coalesce(users.email, '')) as email) normalized
  where exposures.arms = 1
    and exposures.arm in ('current', 'dots')
    and users.deleted_at is null
    and users.created_at >= started.at
    and split_part(normalized.email, '@', 2) <> 'matchharper.com'
    and not exists (select 1 from exclusion_terms term where position(term.value in normalized.email) > 0)
),
included_users as (
  select signups.user_id, signups.created_at from signups
),
test_only_roles as materialized (
  select role.role_id
  from public.company_roles role
  where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
),
${confirmedApplicationCtes({ submitted: "$3", notSubmitted: "$4" })},
-- A later visit: the workspace opened on a later Korean calendar day than the first exposure, within 7 days of it.
returns as materialized (
  select signups.user_id, min(log.created_at) as returned_at
  from signups
  join public.logs log
    on log.user_id = signups.user_id
    and log.type = 'career_app_opened'
    and log.created_at > signups.first_at
    and log.created_at < signups.first_at + interval '8 days'
  where (log.created_at at time zone 'Asia/Seoul')::date > (signups.first_at at time zone 'Asia/Seoul')::date
  group by signups.user_id
),
chats as materialized (
  select
    message.user_id,
    count(*) as turns,
    (array_agg(message.created_at order by message.created_at))[3] as third_at
  from public.talent_messages message
  join signups on signups.user_id = message.user_id
  where message.role = 'user'
    and message.created_at >= signups.first_at
    and coalesce(message.message_type, 'chat') in (
      'chat',
      '${TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST}',
      'agent_introduction_action',
      'career_form_response'
    )
  group by message.user_id
),
recommendations as materialized (
  select
    recommendation.talent_id as user_id,
    count(*) as recommended,
    min(least(recommendation.viewed_at, recommendation.clicked_at)) as viewed_at,
    min(recommendation.feedback_at) filter (where recommendation.feedback is not null) as feedback_at
  from public.talent_opportunity_recommendation recommendation
  join signups on signups.user_id = recommendation.talent_id
  where not exists (select 1 from test_only_roles test where test.role_id = recommendation.role_id)
  group by recommendation.talent_id
),
connections as materialized (
  select contact.talent_id as user_id, min(contact.created_at) as at
  from public.agent_contact_messages contact
  join signups on signups.user_id = contact.talent_id
  where contact.direction = 'to_company'
    and contact.id = contact.root_id
    and contact.created_at >= signups.first_at
    and coalesce(contact.source ->> 'legacyCorrespondence', '') <> 'true'
    and not exists (select 1 from test_only_roles role where role.role_id = contact.role_id)
  group by contact.talent_id

  union all

  select application.user_id, min(application.confirmed_at)
  from applications application
  join signups on signups.user_id = application.user_id
  where application.confirmed_at >= signups.first_at
  group by application.user_id
)
select
  signups.user_id::text as "userId",
  signups.arm,
  signups.first_at as "firstAt",
  returns.returned_at as "returnedAt",
  coalesce(chats.turns, 0)::int as "chatTurns",
  chats.third_at as "chat3At",
  coalesce(recommendations.recommended, 0)::int as "recommended",
  recommendations.viewed_at as "viewedAt",
  recommendations.feedback_at as "feedbackAt",
  (select min(connection.at) from connections connection where connection.user_id = signups.user_id) as "connectedAt"
from signups
left join returns on returns.user_id = signups.user_id
left join chats on chats.user_id = signups.user_id
left join recommendations on recommendations.user_id = signups.user_id
`;
