// Read-only SQL behind /ops/update-metrics (배포 후 실험중인 지표). 화면 원칙은 updateMetrics.ts 맨 위 주석에 있다.
// Shared parameters: $1 window start, $2 window end (timestamptz), $3 excluded email terms.
// The people and test-only Role rules match /ops/metrics (talentMetricsOverview.sql.ts).
// Rows that count per day carry their KST date (`day`); the screen adds days into weeks itself.

import { OPERATIONAL_OPPORTUNITY_FEEDBACK_REASON } from "@/lib/career/opportunityFeedbackSignals";
import { CAREER_REPLY_UNSEEN_TRIGGER } from "@/lib/career/background/unseenReply";
import { BOT_USER_AGENT_PATTERN, ONESCREEN_START_STEPS_SQL } from "@/lib/ops/officialJobsConversion";
import { applicationCtes, confirmedApplicationCtes } from "@/lib/ops/talentMetricsOverview.sql";
import { TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST } from "@/lib/talentOnboarding/onboarding";

/** How long after an email an action still counts as a response to it. */
export const EMAIL_ACTION_WINDOW_HOURS = 72;

/**
 * A turn the person sent Harper in chat: typed, or sent by a chat button (more open positions, an introduction
 * request, a form answer). Onboarding submission, card save/exclude notes, calls and mail are not chat turns.
 */
const CHAT_MESSAGE_TYPES = String.raw`(
  'chat',
  '${TALENT_MESSAGE_TYPE_OPEN_POSITION_RECOMMENDATION_REQUEST}',
  'agent_introduction_action',
  'career_form_response'
)`;

const BASE_CTES = String.raw`
included_users as materialized (
  select users.user_id, users.created_at, users.resume_storage_path, users.resume_file_name, users.resume_links
  from public.talent_users users
  where users.deleted_at is null
    and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
    and not exists (
      select 1
      from unnest(coalesce($3::text[], '{}'::text[])) term(value)
      where nullif(btrim(term.value), '') is not null
        and position(lower(btrim(term.value)) in lower(coalesce(users.email, ''))) > 0
    )
),
test_only_roles as materialized (
  select role.role_id
  from public.company_roles role
  where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
)`;

/**
 * One row per talent who signed up in [$1, $2), with what happened in their first 3 days.
 * 자료: a resume file or a LinkedIn URL on the profile now. 좋아요/싫어요: feedback given in the first 3 days
 * on a recommendation made in the first 3 days. An exclusion because the person already applied counts as 좋아요:
 * it is a good opportunity they had already applied to, and until 2026-11-21 it was stored as a like.
 * 온보딩 완료 (onboardedAt): the earlier of career_onboarding_submitted and the profile_submit turn, the
 * /ops/metrics/funnel rule (SIGNUP_FUNNEL_LOG_STEPS_SQL). 반복 작업 (recurringTaskAt): the first thing the person left
 * Harper to keep doing: a repeating schedule they asked for (Harper's own periodic run, career_check_in, is not one),
 * a company follow or a Gmail connection. 지원·연결 요청 (applyRequestAt): the first 'Harper와 지원하기', 연결 수락 or
 * introduction request, or the first application form Harper showed for a Role (what a request made in chat ends in).
 */
export const UPDATE_METRICS_SIGNUPS_SQL = String.raw`
with ${BASE_CTES},
signups as materialized (
  select
    users.user_id,
    users.created_at,
    users.resume_storage_path is not null
      or nullif(btrim(coalesce(users.resume_file_name, '')), '') is not null
      or exists (
        select 1 from unnest(coalesce(users.resume_links, '{}'::text[])) link(url)
        where link.url ~* '(^|[/.])linkedin\.com'
      ) as has_materials
  from included_users users
  where users.created_at >= $1::timestamptz
    and users.created_at < $2::timestamptz
),
recommendations as materialized (
  select
    recommendation.talent_id,
    count(*) as received,
    min(recommendation.recommended_at) as first_recommended_at,
    count(*) filter (
      where feedback.value = 'like'
        and recommendation.feedback_at < signups.created_at + interval '3 days'
    ) as liked,
    count(*) filter (
      where feedback.value = 'dislike'
        and recommendation.feedback_at < signups.created_at + interval '3 days'
    ) as disliked
  from public.talent_opportunity_recommendation recommendation
  join signups on signups.user_id = recommendation.talent_id
  cross join lateral (
    select case
      when lower(coalesce(recommendation.feedback, '')) in ('like', 'positive') then 'like'
      when lower(coalesce(recommendation.feedback, '')) not in ('dislike', 'negative') then null
      when position('${OPERATIONAL_OPPORTUNITY_FEEDBACK_REASON.AlreadyApplied}' in coalesce(recommendation.feedback_reason, '')) > 0 then 'like'
      else 'dislike'
    end as value
  ) feedback
  where recommendation.recommended_at < signups.created_at + interval '3 days'
    and not exists (select 1 from test_only_roles role where role.role_id = recommendation.role_id)
  group by recommendation.talent_id
),
-- Harper's chat reply showed the Gmail connection card ([[integration:gmail]] or [[integration:gmail-read]]).
-- No index reaches a talent's assistant messages, so read the window once instead of once per signup.
gmail_proposals as materialized (
  select message.user_id, min(message.created_at) as proposed_at
  from public.talent_messages message
  join signups on signups.user_id = message.user_id
  where message.role = 'assistant'
    and message.created_at >= $1::timestamptz
    and message.created_at < $2::timestamptz + interval '3 days'
    and position('[[integration:gmail' in message.content) > 0
  group by message.user_id
),
-- The first chat turn after signing up, read from the window's user turns once
-- (talent_messages_user_created_idx leads with created_at, so a per-signup lookup walks it from the start).
first_chats as materialized (
  select
    message.user_id,
    min(message.created_at) as first_chat_at,
    count(*) filter (where message.created_at < signups.created_at + interval '3 days') as chats_3d
  from public.talent_messages message
  join signups on signups.user_id = message.user_id
  where message.role = 'user'
    and message.created_at >= $1::timestamptz
    and message.created_at < $2::timestamptz + interval '3 days'
    and message.created_at >= signups.created_at
    and coalesce(message.message_type, 'chat') in ${CHAT_MESSAGE_TYPES}
  group by message.user_id
)
select
  signups.user_id::text as "userId",
  signups.created_at as "signedUpAt",
  signups.has_materials as "hasMaterials",
  first_chats.first_chat_at as "firstChatAt",
  coalesce(first_chats.chats_3d, 0)::int as "chats3d",
  submitted.at as "onboardingSubmittedAt",
  least(
    submitted.at,
    (
      select min(message.created_at)
      from public.talent_messages message
      where message.user_id = signups.user_id and message.role = 'user' and message.message_type = 'profile_submit'
    )
  ) as "onboardedAt",
  gmail.at as "gmailAt",
  gmail_proposals.proposed_at as "gmailProposedAt",
  least(
    gmail.at,
    (
      select min(schedule.created_at)
      from public.talent_agent_schedules schedule
      where schedule.talent_id = signups.user_id
        and schedule.schedule_key is distinct from 'career_check_in'
        and (schedule.recurrence is not null or schedule.interval_days is not null)
    ),
    (select min(follow.created_at) from public.talent_company_follow follow where follow.talent_id = signups.user_id)
  ) as "recurringTaskAt",
  least(
    (
      select min(log.created_at)
      from public.logs log
      where log.type in (
          'career_click_apply_with_harper',
          'career_click_history_external_apply_with_harper',
          'career_click_history_submit_internal_connection_acceptance'
        )
        and log.user_id = signups.user_id
    ),
    (
      select min(message.created_at)
      from public.talent_messages message
      where message.user_id = signups.user_id
        and message.message_type in ('agent_introduction_action', 'career_form')
        and (
          message.message_type = 'agent_introduction_action'
          or exists (
            select 1
            from jsonb_array_elements(
              case when jsonb_typeof(message.payload -> 'relatedRefs') = 'array' then message.payload -> 'relatedRefs' else '[]'::jsonb end
            ) ref
            where ref ->> 'type' = 'role'
          )
        )
    ),
    (
      select min(progress.created_at)
      from public.talent_progress progress
      where progress.talent_id = signups.user_id
        and progress.kind in ('candidate_role_recommendation_accepted', 'candidate_requested_connection')
    )
  ) as "applyRequestAt",
  (
    select min(log.created_at)
    from public.logs log
    where log.type = 'career_click_apply_with_harper' and log.user_id = signups.user_id
  ) as "applyWithHarperAt",
  coalesce(recommendations.received, 0)::int as "recommendations3d",
  recommendations.first_recommended_at as "firstRecommendedAt",
  coalesce(recommendations.liked, 0)::int as "liked3d",
  coalesce(recommendations.disliked, 0)::int as "disliked3d"
from signups
left join recommendations on recommendations.talent_id = signups.user_id
left join gmail_proposals on gmail_proposals.user_id = signups.user_id
left join first_chats on first_chats.user_id = signups.user_id
left join lateral (
  select min(log.created_at) as at
  from public.logs log
  where log.type = 'career_onboarding_submitted' and log.user_id = signups.user_id
) submitted on true
left join lateral (
  select min(integration.created_at) as at
  from public.talent_integrations integration
  where integration.talent_id = signups.user_id and integration.provider = 'gmail'
) gmail on true
order by signups.created_at
`;

/**
 * Clicks on an opportunity's main button, each carrying the recommendation in meta_data.opportunityId: 지원하기 on a
 * posting, 연락하기 (합류 방법 찾기 before 2026-12-08) on a company. The list and detail log career_click_history_external_apply; the chat card logs
 * career_click_chat_opportunity_apply (added 2026-12-01) and, for a company, career_click_apply_with_harper. Before that
 * chat log, a posting clicked in chat shows only through the choice made in the window it opens.
 * career_click_posting_apply carries no recommendation and always comes with career_click_history_external_apply.
 */
const OPPORTUNITY_APPLY_CLICKS = String.raw`(
  'career_click_history_external_apply',
  'career_click_mobile_history_external_apply',
  'career_click_chat_opportunity_apply',
  'career_click_apply_with_harper',
  'career_click_history_external_apply_with_harper',
  'career_click_history_external_apply_directly',
  'career_click_mobile_history_external_apply_directly'
)`;

/**
 * Companies (company_workspace_id, no Role) and official external postings Harper recommended per KST day, and how
 * many of each are liked now or had their main button clicked so far. Worker scheduled recommendations, links the
 * person added themselves (user_link_import), internal Roles and hiring posts are left out. 좋아요 follows the signups
 * rule above: an exclusion because the person already applied counts as one.
 */
export const UPDATE_METRICS_RECOMMENDATIONS_SQL = String.raw`
with ${BASE_CTES},
recommendations as materialized (
  select
    recommendation.id,
    recommendation.recommended_at,
    recommendation.role_id is null as is_company,
    case
      when lower(coalesce(recommendation.feedback, '')) in ('like', 'positive') then true
      when lower(coalesce(recommendation.feedback, '')) in ('dislike', 'negative')
        then position('${OPERATIONAL_OPPORTUNITY_FEEDBACK_REASON.AlreadyApplied}' in coalesce(recommendation.feedback_reason, '')) > 0
      else false
    end as liked
  from public.talent_opportunity_recommendation recommendation
  join included_users users on users.user_id = recommendation.talent_id
  left join public.company_roles role on role.role_id = recommendation.role_id
  where recommendation.recommended_at >= $1::timestamptz
    and recommendation.recommended_at < $2::timestamptz
    and coalesce(recommendation.kind, '') not in ('worker', 'user_link_import')
    and (
      (recommendation.role_id is null and recommendation.company_workspace_id is not null)
      or (role.source_type = 'external' and jsonb_typeof(role.information -> 'hiringPost') is distinct from 'object')
    )
),
-- A click can come any time after the recommendation, so read clicks up to now.
clicked as materialized (
  select distinct log.meta_data ->> 'opportunityId' as id
  from public.logs log
  where log.type in ${OPPORTUNITY_APPLY_CLICKS}
    and log.created_at >= $1::timestamptz
)
select
  to_char(recommendations.recommended_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*) filter (where is_company)::int as "companies",
  count(*) filter (where is_company and liked)::int as "companiesLiked",
  count(clicked.id) filter (where is_company)::int as "companiesClicked",
  count(*) filter (where not is_company)::int as "postings",
  count(*) filter (where not is_company and liked)::int as "postingsLiked",
  count(clicked.id) filter (where not is_company)::int as "postingsClicked"
from recommendations
left join clicked on clicked.id = recommendations.id::text
group by 1
order by 1
`;

/** The registrable domain of `${host}`: "team.alwayz.co" → "alwayz.co", "m.x.co.kr" → "x.co.kr". */
const REGISTRABLE_DOMAIN = (host: string) => String.raw`coalesce(
  substring(${host} from '([^.]+\.(?:co|or|ac|go|ne|re|com|net|org)\.[a-z]{2})$'),
  substring(${host} from '([^.]+\.[^.]+)$')
)`;

/**
 * Homepages on these hosts are not the company's own mail domain: hiring and link platforms, and personal mail
 * services (a blog.naver.com homepage would match anyone's mail to a naver.com address).
 */
const SHARED_SITE_HOSTS = String.raw`'(^|\.)(wanted\.co\.kr|ninehire\.site|linkedin\.com|squarespace\.com|notion\.site|github\.io|greetinghr\.com|jumpit\.co\.kr|rocketpunch\.com|jobkorea\.co\.kr|saramin\.co\.kr|bit\.ly|linktr\.ee|instagram\.com|naver\.com|gmail\.com|daum\.net|hanmail\.net)$'`;

/**
 * 회사 연락하기 (2026-12-08): companies Harper recommended per KST day (the companies of
 * UPDATE_METRICS_RECOMMENDATIONS_SQL) and what came of each so far, every count a part of the recommendations it is
 * read against.
 * - chat / run: a recommendation saved while a run without the person was going (opportunity_discovery_run: 3-day runs,
 *   schedules, reviews) is a run's; the rest answered the person in chat. The rule of UPDATE_METRICS_RECOMMENDATION_TURNS_SQL.
 * - clicked: its main button (연락하기, 합류 방법 찾기 before 2026-12-08) was pressed, at the first press.
 * - mailed: the person's Gmail sent mail (email_send succeeded, not a development run) to or cc an address at the
 *   company's homepage domain after the recommendation; clickedMailed: after the first press. Homepages on shared hosts
 *   match nothing.
 * - clickedGmail: of the pressed ones, the person had connected Gmail by a day after the first press.
 * Replies are not counted: the thread waits that would record them (mailWait.ts) are closed right after each send.
 */
export const UPDATE_METRICS_COMPANY_CONTACT_SQL = String.raw`
with ${BASE_CTES},
recommendations as materialized (
  select recommendation.id, recommendation.talent_id, recommendation.recommended_at, recommendation.company_workspace_id
  from public.talent_opportunity_recommendation recommendation
  join included_users users on users.user_id = recommendation.talent_id
  where recommendation.recommended_at >= $1::timestamptz
    and recommendation.recommended_at < $2::timestamptz
    and coalesce(recommendation.kind, '') not in ('worker', 'user_link_import')
    and recommendation.role_id is null
    and recommendation.company_workspace_id is not null
),
background_runs as materialized (
  select
    run.talent_id,
    coalesce(run.started_at, run.created_at) as started_at,
    coalesce(run.completed_at, run.updated_at) as ended_at
  from public.opportunity_discovery_run run
  where run.talent_id in (select talent_id from recommendations)
    and run.created_at >= $1::timestamptz - interval '1 day'
    and run.created_at < $2::timestamptz
),
-- A press can come any time after the recommendation, so read presses up to now.
clicks as materialized (
  select log.meta_data ->> 'opportunityId' as id, min(log.created_at) as clicked_at
  from public.logs log
  where log.type in ${OPPORTUNITY_APPLY_CLICKS}
    and log.created_at >= $1::timestamptz
  group by 1
),
company_domains as materialized (
  select site.company_workspace_id, ${REGISTRABLE_DOMAIN("site.host")} as domain
  from (
    select
      workspace.company_workspace_id,
      substring(lower(workspace.homepage_url) from '^(?:[a-z][a-z0-9+.-]*://)?(?:www\.)?([^/:?#[:space:]]+)') as host
    from public.company_workspace workspace
    where workspace.company_workspace_id in (select company_workspace_id from recommendations)
  ) site
  where site.host !~ ${SHARED_SITE_HOSTS}
),
sent as materialized (
  select operation.user_id, operation.created_at as sent_at, ${REGISTRABLE_DOMAIN("address.host")} as domain
  from public.talent_external_operations operation
  cross join lateral jsonb_array_elements_text(
    coalesce(operation.request -> 'snapshot' -> 'to', '[]'::jsonb) || coalesce(operation.request -> 'snapshot' -> 'cc', '[]'::jsonb)
  ) recipient(value)
  cross join lateral (select substring(lower(recipient.value) from '@([^>[:space:]]+)') as host) address
  where operation.kind = 'email_send'
    and operation.status = 'succeeded'
    and operation.user_id in (select talent_id from recommendations)
    and operation.created_at >= $1::timestamptz
    and coalesce(operation.request ->> 'execution_environment', 'production') not like 'development%'
),
outcomes as (
  select
    recommendation.recommended_at,
    exists (
      select 1
      from background_runs run
      where run.talent_id = recommendation.talent_id
        and recommendation.recommended_at >= run.started_at
        and recommendation.recommended_at <= run.ended_at
    ) as in_run,
    clicks.clicked_at,
    exists (
      select 1
      from sent
      join company_domains company on company.domain = sent.domain
      where company.company_workspace_id = recommendation.company_workspace_id
        and sent.user_id = recommendation.talent_id
        and sent.sent_at >= recommendation.recommended_at
    ) as mailed,
    exists (
      select 1
      from sent
      join company_domains company on company.domain = sent.domain
      where company.company_workspace_id = recommendation.company_workspace_id
        and sent.user_id = recommendation.talent_id
        and sent.sent_at >= clicks.clicked_at
    ) as mailed_after_click,
    exists (
      select 1
      from public.talent_integrations gmail
      where gmail.talent_id = recommendation.talent_id
        and gmail.provider = 'gmail'
        and gmail.created_at < clicks.clicked_at + interval '1 day'
    ) as gmail_by_click
  from recommendations recommendation
  left join clicks on clicks.id = recommendation.id::text
)
select
  to_char(recommended_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*) filter (where not in_run)::int as "chat",
  count(clicked_at) filter (where not in_run)::int as "chatClicked",
  count(*) filter (where in_run)::int as "run",
  count(clicked_at) filter (where in_run)::int as "runClicked",
  count(*) filter (where mailed)::int as "mailed",
  count(clicked_at) filter (where mailed_after_click)::int as "clickedMailed",
  count(clicked_at) filter (where gmail_by_click)::int as "clickedGmail"
from outcomes
group by 1
order by 1
`;

/**
 * Browsers that saw the candidate landing (/ logs landing_stats_exposure; other pages do not) in [$1, $2), at their
 * first exposure in the window, when they first pressed a start button there (click_start*: the body, header, footer
 * and /about buttons, which all go to the login screen), when that browser signed up (career_signup_completed carries
 * the landing id), and when that signup finished onboarding: the earlier of career_onboarding_submitted and the
 * profile_submit turn, the /ops/metrics/funnel '온보딩 완료' rule (SIGNUP_FUNNEL_LOG_STEPS_SQL).
 * Members are left out (2026-12-08, "재로그인은 빼야지"): a browser that signed in with the address of an account made
 * before the visit (login_email:<address>:…), or that had signed up before it.
 */
export const UPDATE_METRICS_LANDING_SQL = String.raw`
with visits as materialized (
  select local_id, min(created_at) as first_seen_at
  from public.landing_logs
  where type = 'landing_stats_exposure'
    and local_id is not null
    and created_at >= $1::timestamptz
    and created_at < $2::timestamptz
  group by local_id
),
signups as materialized (
  select log.meta_data ->> 'landingLocalId' as local_id, log.user_id, log.created_at
  from public.logs log
  where log.type = 'career_signup_completed'
    and nullif(log.meta_data ->> 'landingLocalId', '') is not null
),
member_since as materialized (
  select lower(btrim(users.email)) as email, min(users.created_at) as created_at
  from public.talent_users users
  where nullif(btrim(users.email), '') is not null
  group by 1
),
members as materialized (
  select visits.local_id
  from visits
  join public.landing_logs log on log.local_id = visits.local_id and log.type like 'login_email:%'
  join member_since on member_since.email = lower(btrim(split_part(log.type, ':', 2)))
  where member_since.created_at < visits.first_seen_at
  union
  select visits.local_id
  from visits
  join signups on signups.local_id = visits.local_id and signups.created_at < visits.first_seen_at
),
starts as (
  select visits.local_id, min(log.created_at) as at
  from visits
  join public.landing_logs log
    on log.local_id = visits.local_id and log.type like 'click_start%' and log.created_at >= visits.first_seen_at
  group by visits.local_id
),
onboarded as (
  select
    people.user_id,
    least(
      (
        select min(log.created_at)
        from public.logs log
        where log.type = 'career_onboarding_submitted' and log.user_id = people.user_id
      ),
      (
        select min(message.created_at)
        from public.talent_messages message
        where message.user_id = people.user_id and message.role = 'user' and message.message_type = 'profile_submit'
      )
    ) as onboarded_at
  from (
    select distinct signups.user_id
    from signups
    join visits on visits.local_id = signups.local_id
    where signups.user_id is not null
  ) people
)
select
  visits.first_seen_at as "at",
  starts.at as "startedAt",
  min(signups.created_at) as "signedUpAt",
  min(onboarded.onboarded_at) as "onboardedAt"
from visits
left join starts on starts.local_id = visits.local_id
left join signups on signups.local_id = visits.local_id and signups.created_at >= visits.first_seen_at
left join onboarded on onboarded.user_id = signups.user_id
where not exists (select 1 from members where members.local_id = visits.local_id)
group by visits.local_id, visits.first_seen_at, starts.at
order by visits.first_seen_at
`;

/**
 * /jobs rows (official_job_events) for the /jobs queries below, crawlers left out by the /ops/jobs user-agent rule, and
 * the browsers the posting card opened from another (its Safari button out of an in-app browser, a copied link): such a
 * browser logs its card steps with fromVisitor = the first browser, so it is that person, never one of its own.
 */
const JOBS_ROWS_CTES = String.raw`
jobs_rows as materialized (
  select
    event.anonymous_id,
    event.event_type,
    event.created_at,
    event.user_id,
    event.metadata ->> 'step' as step,
    coalesce(event.metadata ->> 'inApp', 'false') = 'true' as in_app,
    nullif(event.metadata ->> 'lid', '') as lid,
    nullif(event.metadata ->> 'fromVisitor', '') as from_visitor,
    event.metadata ->> 'source' as source
  from public.official_job_events event
  where coalesce(event.user_agent, '') !~* '${BOT_USER_AGENT_PATTERN}'
),
hops as materialized (
  select distinct anonymous_id as alias, from_visitor as origin
  from jobs_rows
  where event_type = 'job_onescreen_step'
    and anonymous_id is not null
    and from_visitor is not null
    and from_visitor <> anonymous_id
)`;

/**
 * The accounts of the /jobs browsers in the CTE `browsers` (anonymous_id, at). A browser, the browsers the card opened
 * from it (hops) and the login ids (lid) their login page and card steps recorded (a UTM visit keeps its own landing
 * id), plus the browsers whose rows carried one of those ids (a login page opened outside an in-app browser), are one
 * person. Their accounts: the user on their /jobs rows, a signup carrying one of their ids as its landing id
 * (career_signup_completed), an address they signed in with (landing_logs login_email:<address>:…). Needs
 * JOBS_ROWS_CTES. Each id's sign-ins are read through the local_id index, one id at a time.
 */
const jobsAccountCtes = (browsers: string) => String.raw`
members as materialized (
  select anonymous_id, anonymous_id as browser from ${browsers}
  union
  select hops.origin, hops.alias from hops join ${browsers} on ${browsers}.anonymous_id = hops.origin
),
own_keys as materialized (
  select anonymous_id, browser as key from members
  union
  select members.anonymous_id, jobs_rows.lid
  from members
  join jobs_rows on jobs_rows.anonymous_id = members.browser
  where jobs_rows.lid is not null
),
keys as materialized (
  select anonymous_id, key from own_keys
  union
  select own_keys.anonymous_id, other.anonymous_id
  from own_keys
  join jobs_rows other on other.lid = own_keys.key
  where other.anonymous_id is not null
),
sign_ins as materialized (
  select keys.anonymous_id, sign_in.email, sign_in.created_at
  from keys
  cross join lateral (
    select lower(btrim(split_part(log.type, ':', 2))) as email, log.created_at
    from public.landing_logs log
    where log.local_id = keys.key and log.type like 'login_email:%'
  ) sign_in
),
signup_ids as materialized (
  select log.meta_data ->> 'landingLocalId' as key, log.user_id
  from public.logs log
  where log.type = 'career_signup_completed'
    and nullif(log.meta_data ->> 'landingLocalId', '') is not null
    and log.user_id is not null
),
accounts as materialized (
  select keys.anonymous_id, row.user_id::uuid as user_id
  from keys
  join jobs_rows row on row.anonymous_id = keys.key
  where pg_input_is_valid(row.user_id, 'uuid')
  union
  select keys.anonymous_id, signup_ids.user_id
  from keys
  join signup_ids on signup_ids.key = keys.key
  union
  select sign_ins.anonymous_id, users.user_id
  from sign_ins
  join public.talent_users users on lower(btrim(users.email)) = sign_ins.email
)`;

/**
 * The /jobs path (/jobs 공고 카드 가입): browsers that opened a /jobs posting (job_detail_view) for the first time in
 * [$1, $2), and when an account made from that visit finished signing up: the earlier of career_onboarding_submitted
 * and the profile_submit turn (the /ops/metrics/funnel '온보딩 완료' rule), on the login page and the 5-step form before
 * the posting card, on the card's sign-up after it. The visit is the step both paths share: the card makes the
 * account (verifies the address) late, often just before its sign-up, so an account alone is not the same step before
 * and after it. Linking follows jobsAccountCtes. Members are left out: a browser tied to an account made before its
 * first view, or one that signed in before it. A browser tied to a left-out account (staff, excluded terms) is left
 * out too.
 * The card's steps on the way, each the person's first one after the view, from any of their browsers (the card's
 * Safari hop included), by the card's own step names (job_onescreen_step metadata.step):
 * - cardStartedAt: the phone's card page opened (open), or a start on the card (ONESCREEN_START_STEPS, the /ops/jobs
 *   rule); the PC card's view only shows it.
 * - verifiedAt: the account confirmed on the card: the email code (email_verified), or back from Google with the
 *   account's name taken (name_done from google); the card logs no step of its own for a Google sign-in. For someone who
 *   started on the card, a new account made from the visit counts too, when the card's step was not logged (4 of the
 *   62 A/B card sign-ups, 11/25–12/10, had neither step): the card makes the account right after the code or Google.
 *   Without a start on the card (the /jobs list's login page) an account is no card step.
 * - namedAt: a name the card asked for (name_done typed, or kept from an earlier unfinished sign-up): it asks only on
 *   the email way.
 * - materialAt: a résumé or a LinkedIn address given (material_done).
 */
export const UPDATE_METRICS_JOBS_PATH_SQL = String.raw`
with ${BASE_CTES},
${JOBS_ROWS_CTES},
visitors as materialized (
  select first_view.anonymous_id, first_view.at
  from (
    select anonymous_id, min(created_at) as at
    from jobs_rows
    where event_type = 'job_detail_view' and anonymous_id is not null
    group by anonymous_id
  ) first_view
  where first_view.at >= $1::timestamptz
    and first_view.at < $2::timestamptz
    and not exists (select 1 from hops where hops.alias = first_view.anonymous_id)
),
${jobsAccountCtes("visitors")},
finishes as materialized (
  select
    people.user_id,
    least(
      (
        select min(log.created_at)
        from public.logs log
        where log.type = 'career_onboarding_submitted' and log.user_id = people.user_id
      ),
      (
        select min(message.created_at)
        from public.talent_messages message
        where message.user_id = people.user_id and message.role = 'user' and message.message_type = 'profile_submit'
      )
    ) as at
  from (select distinct user_id from accounts) people
),
linked as materialized (
  select
    visitors.anonymous_id,
    bool_or(users.created_at < visitors.at or included.user_id is null) as left_out,
    min(users.created_at) filter (where users.created_at >= visitors.at and included.user_id is not null) as account_at,
    min(finishes.at) filter (where users.created_at >= visitors.at and included.user_id is not null) as finished_at
  from visitors
  join accounts using (anonymous_id)
  join public.talent_users users on users.user_id = accounts.user_id
  left join included_users included on included.user_id = accounts.user_id
  left join finishes on finishes.user_id = accounts.user_id
  group by visitors.anonymous_id
),
card_steps as materialized (
  select
    members.anonymous_id,
    min(row.created_at) filter (where row.step = 'open' or row.step in ${ONESCREEN_START_STEPS_SQL}) as started_at,
    min(row.created_at) filter (
      where row.step = 'email_verified' or (row.step = 'name_done' and row.source = 'google')
    ) as verified_at,
    min(row.created_at) filter (where row.step = 'name_done' and row.source in ('typed', 'earlier')) as named_at,
    min(row.created_at) filter (where row.step = 'material_done') as material_at
  from members
  join visitors using (anonymous_id)
  join jobs_rows row on row.anonymous_id = members.browser
  where row.event_type = 'job_onescreen_step'
    and row.created_at >= visitors.at
  group by members.anonymous_id
)
select
  visitors.at as "at",
  linked.finished_at as "finishedAt",
  card_steps.started_at as "cardStartedAt",
  least(
    card_steps.verified_at,
    case when card_steps.started_at is not null then linked.account_at end
  ) as "verifiedAt",
  card_steps.named_at as "namedAt",
  card_steps.material_at as "materialAt"
from visitors
left join linked using (anonymous_id)
left join card_steps using (anonymous_id)
where not coalesce(linked.left_out, false)
  and not exists (
    select 1 from sign_ins
    where sign_ins.anonymous_id = visitors.anonymous_id and sign_ins.created_at < visitors.at
  )
order by visitors.at
`;

/**
 * Browsers whose first /jobs sign-up screen opened in an in-app browser (LinkedIn, Instagram…) in [$1, $2), and when
 * the same person opened a sign-up screen in Safari·Chrome from there. The sign-up screen is the /jobs login page
 * (jobs_login_step, step 'view'; before the posting card, and still for the /jobs list) or the posting's card
 * (job_onescreen_step, step 'open' or 'view'); both log inApp. Safari·Chrome from there: a login page outside the app
 * that carried one of the browser's ids as lid, or a card the card opened from it (fromVisitor), in another browser.
 * Linking and members follow UPDATE_METRICS_JOBS_PATH_SQL, from the first sign-up screen.
 */
export const UPDATE_METRICS_JOBS_IN_APP_SQL = String.raw`
with ${BASE_CTES},
${JOBS_ROWS_CTES},
screens as materialized (
  select anonymous_id, event_type, created_at, in_app, lid, from_visitor
  from jobs_rows
  where (event_type = 'jobs_login_step' and step = 'view')
    or (event_type = 'job_onescreen_step' and step in ('open', 'view'))
),
first_screens as materialized (
  select first_screen.anonymous_id, first_screen.at
  from (
    select distinct on (anonymous_id) anonymous_id, created_at as at, in_app
    from screens
    where anonymous_id is not null
    order by anonymous_id, created_at
  ) first_screen
  where first_screen.in_app
    and first_screen.at >= $1::timestamptz
    and first_screen.at < $2::timestamptz
    and not exists (select 1 from hops where hops.alias = first_screen.anonymous_id)
),
${jobsAccountCtes("first_screens")},
left_out as materialized (
  select distinct first_screens.anonymous_id
  from first_screens
  join accounts using (anonymous_id)
  join public.talent_users users on users.user_id = accounts.user_id
  left join included_users included on included.user_id = accounts.user_id
  where users.created_at < first_screens.at or included.user_id is null
),
-- Two equality joins instead of one OR, so both can hash.
outside_rows as materialized (
  select own_keys.anonymous_id, screen.anonymous_id as browser, screen.created_at
  from own_keys
  join screens screen on screen.lid = own_keys.key
  where screen.event_type = 'jobs_login_step' and not screen.in_app
  union all
  select own_keys.anonymous_id, screen.anonymous_id, screen.created_at
  from own_keys
  join screens screen on screen.from_visitor = own_keys.key
  where screen.event_type = 'job_onescreen_step' and not screen.in_app
),
outside as materialized (
  select first_screens.anonymous_id, min(outside_rows.created_at) as at
  from first_screens
  join outside_rows using (anonymous_id)
  where outside_rows.browser is distinct from first_screens.anonymous_id
    and outside_rows.created_at >= first_screens.at
  group by first_screens.anonymous_id
)
select first_screens.at as "at", outside.at as "outsideAt"
from first_screens
left join outside using (anonymous_id)
where not exists (select 1 from left_out where left_out.anonymous_id = first_screens.anonymous_id)
  and not exists (
    select 1 from sign_ins
    where sign_ins.anonymous_id = first_screens.anonymous_id and sign_ins.created_at < first_screens.at
  )
order by first_screens.at
`;

/**
 * Addresses that clicked an Ashley mail's link (gtm_mails.first_opened_at of the first mail or its follow-up, the
 * agent funnel's clicked_at) for the first time in [$1, $2), and when a new account was made from it: one made from the
 * mail's link (career_signup_completed with gtm=<mail id>), one that claimed the mail, or one with that address, made
 * after the mail went out, when the mail page's start button was first pressed (gtm_mails.first_cta_at), and when such
 * an account finished onboarding (the /ops/metrics/funnel '온보딩 완료' rule:
 * the earlier of career_onboarding_submitted and the profile_submit turn). The agent funnel's rules: test people and requests people sent themselves (method
 * 'request') are left out, and so are members (an account tied to the address made before the mail) and addresses
 * tied to a left-out account.
 */
export const UPDATE_METRICS_ASHLEY_CLICKS_SQL = String.raw`
with ${BASE_CTES},
mails as materialized (
  select
    lower(btrim(mail.to_email)) as email,
    mail.created_at as sent_at,
    least(mail.first_opened_at, followup.first_opened_at) as clicked_at,
    -- Read through to_jsonb so this works before 20261209150000_gtm_mails_cta adds the column (then nothing counts).
    least((to_jsonb(mail) ->> 'first_cta_at')::timestamptz, (to_jsonb(followup) ->> 'first_cta_at')::timestamptz) as cta_at,
    mail.id::text as mail_id,
    followup.id::text as followup_id,
    mail.claimed_talent_id,
    followup.claimed_talent_id as followup_claimed_talent_id
  from public.gtm_agent_people person
  join public.gtm_mails mail
    on mail.id = person.mail_id and mail.status in ('sent', 'sending') and mail.audience = 'candidate'
  left join public.gtm_mails followup
    on followup.id = person.followup_mail_id and followup.status in ('sent', 'sending')
  where not coalesce(person.is_test, false)
    and coalesce(person.method, '') <> 'request'
    and nullif(btrim(mail.to_email), '') is not null
),
clicks as materialized (
  select *
  from (select distinct on (email) * from mails where clicked_at is not null order by email, clicked_at) first_click
  where clicked_at >= $1::timestamptz and clicked_at < $2::timestamptz
),
mail_signups as materialized (
  select lower(substring(log.meta_data ->> 'landingPath' from 'gtm=([0-9a-fA-F-]{36})')) as mail_id, log.user_id
  from public.logs log
  where log.type = 'career_signup_completed'
    and log.meta_data ->> 'landingPath' like '%gtm=%'
    and log.created_at >= $1::timestamptz
    and log.user_id is not null
),
accounts as (
  select clicks.email, mail_signups.user_id
  from clicks
  join mail_signups on mail_signups.mail_id in (clicks.mail_id, clicks.followup_id)
  union
  select clicks.email, claimed.user_id
  from clicks
  cross join lateral unnest(array[clicks.claimed_talent_id, clicks.followup_claimed_talent_id]) claimed(user_id)
  where claimed.user_id is not null
  union
  select clicks.email, users.user_id
  from clicks
  join public.talent_users users on lower(btrim(users.email)) = clicks.email
),
linked as (
  select
    clicks.email,
    bool_or(users.created_at < clicks.sent_at or included.user_id is null) as left_out,
    min(users.created_at) filter (where users.created_at >= clicks.sent_at and included.user_id is not null) as signed_up_at,
    min(onboarded.at) filter (where users.created_at >= clicks.sent_at and included.user_id is not null) as onboarded_at
  from clicks
  join accounts using (email)
  join public.talent_users users on users.user_id = accounts.user_id
  left join included_users included on included.user_id = accounts.user_id
  cross join lateral (
    select least(
      (
        select min(log.created_at)
        from public.logs log
        where log.type = 'career_onboarding_submitted' and log.user_id = accounts.user_id
      ),
      (
        select min(message.created_at)
        from public.talent_messages message
        where message.user_id = accounts.user_id and message.role = 'user' and message.message_type = 'profile_submit'
      )
    ) as at
  ) onboarded
  group by clicks.email
)
select
  clicks.clicked_at as "at",
  clicks.cta_at as "ctaAt",
  linked.signed_up_at as "signedUpAt",
  linked.onboarded_at as "onboardedAt"
from clicks
left join linked using (email)
where not coalesce(linked.left_out, false)
  and split_part(clicks.email, '@', 2) <> 'matchharper.com'
order by clicks.clicked_at
`;

/**
 * Browsers that first came to a /jobs posting from Google job search in [$1, $2), and when the same browser signed up
 * (the landing rule above: career_signup_completed carries the browser's landingLocalId). Google tags the links in its
 * job search with utm_source=google_jobs_apply; that tag is the only sign of the path.
 */
export const UPDATE_METRICS_GOOGLE_JOBS_SQL = String.raw`
with visits as materialized (
  select event.anonymous_id as local_id, min(event.created_at) as first_seen_at
  from public.official_job_events event
  where event.anonymous_id is not null
    and event.created_at >= $1::timestamptz
    and event.created_at < $2::timestamptz
    and event.path ~* '[?&]utm_source=google_jobs_apply([&#]|$)'
  group by event.anonymous_id
),
signups as (
  select log.meta_data ->> 'landingLocalId' as local_id, log.created_at
  from public.logs log
  join visits on visits.local_id = log.meta_data ->> 'landingLocalId'
  where log.type = 'career_signup_completed'
    and log.created_at >= $1::timestamptz
)
select
  visits.first_seen_at as "at",
  min(signups.created_at) as "signedUpAt"
from visits
left join signups on signups.local_id = visits.local_id and signups.created_at >= visits.first_seen_at
group by visits.local_id, visits.first_seen_at
order by visits.first_seen_at
`;

/**
 * For each talent who signed up in [$1, $2): when they were first connected (the /ops/metrics rule: a 대신 지원 that
 * was really submitted, or an introduction delivered to the company) and when they first applied (connected, a
 * 맡김 by the /ops/metrics rule, or their own '직접 지원했어요'). $4 / $5 are SUBMITTED_SENTENCE /
 * NOT_SUBMITTED_SENTENCE (talentMetricsOverview.server.ts). Talents who never applied have no row.
 */
export const UPDATE_METRICS_CONNECTIONS_SQL = String.raw`
with ${BASE_CTES},
${applicationCtes({ submitted: "$4", notSubmitted: "$5" })},
signups as materialized (
  select users.user_id
  from included_users users
  where users.created_at >= $1::timestamptz
    and users.created_at < $2::timestamptz
),
steps as (
  -- 연결 (the /ops/metrics rule): a submitted 대신 지원 or a delivered introduction.
  select user_id, connected_at as at, true as connected from external_connections
  union all
  select user_id, connected_at, true from internal_connections
  -- 맡김 (the /ops/metrics rule): a confirmed 대신 지원, whether or not it was submitted, and the 맡김 clicks.
  union all
  select user_id, confirmed_at, false from applications
  union all
  select user_id, created_at, false from delegation_clicks
  -- '직접 지원했어요' on an opportunity, PC and phone (the events the daily debug report reads).
  union all
  select log.user_id, log.created_at, false
  from public.logs log
  join signups on signups.user_id = log.user_id
  where log.type in ('career_click_history_external_apply_directly', 'career_click_mobile_history_external_apply_directly')
    and log.created_at >= $1::timestamptz
)
select
  signups.user_id::text as "userId",
  min(steps.at) filter (where steps.connected) as "connectedAt",
  min(steps.at) as "appliedAt"
from signups
join steps on steps.user_id = signups.user_id
group by signups.user_id
`;

/** Current /jobs linkage; test Roles and links to external Roles do not enter either cohort. */
export const UPDATE_METRICS_JOBS_SQL = String.raw`
select job.slug, job.role_id::text as "roleId"
from public.official_jobs job
left join public.company_roles role on role.role_id = job.role_id
where job.role_id is null
  or (role.source_type = 'internal' and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true')
`;

/**
 * $1: JSON of { userId, roleId } for included signups attributed to linked /jobs postings.
 * Requests count when durably admitted, even before the introduction is sent. Acceptance and introduction
 * progress also cover older flows and requests made in conversation. A click alone is not a submitted request.
 */
export const UPDATE_METRICS_JOB_ROLE_CONVERSIONS_SQL = String.raw`
with signups as materialized (
  select users.user_id, users.created_at, role.role_id
  from jsonb_to_recordset($1::jsonb) entry("userId" uuid, "roleId" uuid)
  join public.talent_users users on users.user_id = entry."userId"
  join public.company_roles role on role.role_id = entry."roleId"
  where role.source_type = 'internal'
    and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true'
)
select
  signups.user_id::text as "userId",
  exists (
    select 1 from public.talent_opportunity_recommendation recommendation
    where recommendation.talent_id = signups.user_id
      and recommendation.role_id = signups.role_id
      and recommendation.recommended_at >= signups.created_at
      and recommendation.recommended_at < signups.created_at + interval '3 days'
  ) as "recommended3d",
  (
    exists (
      select 1 from public.talent_messages message
      where message.user_id = signups.user_id
        and message.role = 'user'
        and message.message_type = 'agent_introduction_action'
        and message.payload ->> 'roleId' = signups.role_id::text
        and message.created_at >= signups.created_at
        and message.created_at < signups.created_at + interval '3 days'
    )
    or exists (
      select 1 from public.talent_opportunity_recommendation recommendation
      where recommendation.talent_id = signups.user_id
        and recommendation.role_id = signups.role_id
        and lower(recommendation.feedback) in ('like', 'positive')
        and recommendation.feedback_at >= signups.created_at
        and recommendation.feedback_at < signups.created_at + interval '3 days'
    )
    or exists (
      select 1 from public.talent_progress progress
      where progress.talent_id = signups.user_id
        and progress.role_id = signups.role_id
        and (
          progress.kind = 'candidate_role_recommendation_accepted'
          or (progress.kind = 'intro_to_company' and progress.metadata ->> 'deliveryOwner' = 'agent_contact_v1')
        )
        and progress.created_at >= signups.created_at
        and progress.created_at < signups.created_at + interval '3 days'
    )
  ) as "connectionRequested3d"
from signups
`;

/** Whether the person emailed Harper within 72 hours after `${at}`. `${talent}` is their id. */
const REPLIED_AFTER = (talent: string, at: string) => String.raw`exists (
  select 1
  from public.career_email_messages reply
  where reply.talent_id = ${talent}
    and reply.direction = 'inbound'
    and reply.occurred_at > ${at}
    and reply.occurred_at <= ${at} + interval '${EMAIL_ACTION_WINDOW_HOURS} hours'
)`;

/**
 * Whether the person acted within 72 hours after `${at}`: a reply email, a chat turn, or a reaction to an opportunity
 * (feedback or a saved-stage change). `${talent}` is their id. Used for every email Harper sent.
 */
const ACTED_AFTER = (talent: string, at: string) => String.raw`(
  ${REPLIED_AFTER(talent, at)}
  or exists (
    select 1
    from public.talent_messages turn
    where turn.user_id = ${talent}
      and turn.role = 'user'
      and coalesce(turn.message_type, 'chat') in ${CHAT_MESSAGE_TYPES}
      and turn.created_at > ${at}
      and turn.created_at <= ${at} + interval '${EMAIL_ACTION_WINDOW_HOURS} hours'
  )
  or exists (
    select 1
    from public.talent_opportunity_recommendation recommendation
    where recommendation.talent_id = ${talent}
      and recommendation.feedback_at > ${at}
      and recommendation.feedback_at <= ${at} + interval '${EMAIL_ACTION_WINDOW_HOURS} hours'
  )
  or exists (
    select 1
    from public.talent_progress progress
    where progress.talent_id = ${talent}
      and progress.kind = 'saved_stage_changed'
      and progress.created_at > ${at}
      and progress.created_at <= ${at} + interval '${EMAIL_ACTION_WINDOW_HOURS} hours'
  )
)`;

/**
 * Every email a scheduled Career run sent a talent (career_email_messages, outbound and sent, linked through
 * metadata.discoveryRunId) per KST send day. A run is scheduled by the rule of isScheduledCareerRun
 * (src/lib/career/background/scheduledModel.ts), plus periodic_refresh_due, the periodic recommendation that sent
 * these emails until 2026-11-04. Replies to the person's own email, /ops/crm broadcasts and mail from other runs
 * are left out. Split by whether it carried choice buttons, and how many of each the person acted on within 72
 * hours. An email had buttons when its
 * saved Markdown holds a choice block with at least two choices, the rule the renderer uses
 * (src/lib/career/choiceButtons.ts).
 */
export const UPDATE_METRICS_EMAILS_SQL = String.raw`
with ${BASE_CTES},
emails as materialized (
  select
    mail.talent_id,
    mail.occurred_at,
    exists (
      select 1
      from regexp_matches(
        coalesce(message.content, ''),
        '\[\[CAREER_CHOICE_BUTTONS\]\](.*?)\[\[/CAREER_CHOICE_BUTTONS\]\]',
        'g'
      ) block(parts)
      cross join lateral (select btrim(block.parts[1]) as payload) choice
      where case
        when not pg_input_is_valid(choice.payload, 'jsonb') then 0
        when jsonb_typeof(choice.payload::jsonb) = 'array' then jsonb_array_length(choice.payload::jsonb)
        when jsonb_typeof(choice.payload::jsonb -> 'choices') = 'array' then jsonb_array_length(choice.payload::jsonb -> 'choices')
        else 0
      end >= 2
    ) as has_choices
  from public.career_email_messages mail
  join included_users users on users.user_id = mail.talent_id
  join public.opportunity_discovery_run run on run.id = case
    when pg_input_is_valid(mail.metadata ->> 'discoveryRunId', 'uuid') then (mail.metadata ->> 'discoveryRunId')::uuid
  end
  left join public.talent_messages message on message.id = mail.talent_message_id
  where mail.direction = 'outbound'
    and mail.status = 'sent'
    and (
      run.trigger in ('career_schedule_due', 'career_daily_due', 'periodic_refresh_due')
      or (
        run.trigger = 'career_source_reconciled'
        and exists (
          select 1
          from jsonb_array_elements(
            case when jsonb_typeof(run.trigger_payload -> 'sourceEvents') = 'array'
              then run.trigger_payload -> 'sourceEvents' else '[]'::jsonb end
          ) event
          where event ->> 'sourceKind' = 'schedule' or coalesce(event ->> 'dailySourceId', '') <> ''
        )
        and not exists (
          select 1
          from jsonb_array_elements(
            case when jsonb_typeof(run.trigger_payload -> 'sourceEvents') = 'array'
              then run.trigger_payload -> 'sourceEvents' else '[]'::jsonb end
          ) event
          where event ->> 'sourceKind' = 'agent_contact'
        )
      )
    )
    and mail.occurred_at >= $1::timestamptz
    and mail.occurred_at < $2::timestamptz
),
acted as (
  select
    to_char(emails.occurred_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as day,
    emails.has_choices,
    ${ACTED_AFTER("emails.talent_id", "emails.occurred_at")} as acted,
    ${REPLIED_AFTER("emails.talent_id", "emails.occurred_at")} as replied
  from emails
)
select
  day as "day",
  count(*) filter (where has_choices)::int as "choiceEmails",
  count(*) filter (where has_choices and acted)::int as "choiceActed",
  count(*) filter (where not has_choices)::int as "plainEmails",
  count(*) filter (where not has_choices and acted)::int as "plainActed",
  count(*) filter (where has_choices and replied)::int as "choiceReplied",
  count(*) filter (where not has_choices and replied)::int as "plainReplied"
from acted
group by day
order by day
`;

/**
 * Replies a person left unseen in Career (Career runs with trigger career_reply_unseen) per KST day of the run: how
 * many the agent reviewed, how many it emailed (a sent email delivery from that run), and how many of those emails the
 * person acted on within 72 hours.
 */
export const UPDATE_METRICS_UNSEEN_REPLIES_SQL = String.raw`
with ${BASE_CTES},
runs as materialized (
  select run.id, run.talent_id, run.created_at
  from public.opportunity_discovery_run run
  join included_users users on users.user_id = run.talent_id
  where run.trigger = '${CAREER_REPLY_UNSEEN_TRIGGER}'
    and run.created_at >= $1::timestamptz
    and run.created_at < $2::timestamptz
),
sent as materialized (
  select runs.id as run_id, min(delivery.sent_at) as sent_at
  from runs
  join public.talent_opportunity_delivery delivery on delivery.discovery_run_id = runs.id
  where delivery.channel = 'email' and delivery.status = 'sent' and delivery.sent_at is not null
  group by runs.id
)
select
  to_char(runs.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*)::int as "reviewed",
  count(sent.run_id)::int as "emailed",
  count(sent.run_id) filter (where ${ACTED_AFTER("runs.talent_id", "sent.sent_at")})::int as "acted"
from runs
left join sent on sent.run_id = runs.id
group by 1
order by 1
`;

/** A log of `type` by `log`'s person, at or before `log`, for the same `key` in meta_data (roleId or companyId). */
const OPENED_BEFORE = (log: string, type: string, key: string) => String.raw`exists (
  select 1
  from public.logs opened
  where opened.type = '${type}'
    and opened.user_id = ${log}.user_id
    and opened.created_at <= ${log}.created_at
    and opened.meta_data ->> '${key}' = ${log}.meta_data ->> '${key}'
)`;

/**
 * Who clicked each watched place on Career and who reacted after, one row per (KST day, metric, person); the keys
 * are SURFACE_PEOPLE_METRICS (updateMetrics.ts). A reaction belongs to a place when the person opened that posting
 * or company there first: 관심 있어요·지원하기 on a posting page (career_click_posting_positive|apply, roleId), or a
 * follow (career_click_company_follow, companyId). 관심 있어요 on a row of the page itself
 * (career_click_reviewed_role_positive) is a reaction there without opening anything. A 할 일 reaching chat is logged by the chat route
 * (career_action_item_sent); counting it from talent_messages.payload would read every message's payload.
 */
export const UPDATE_METRICS_SURFACES_SQL = String.raw`
with ${BASE_CTES},
logs as materialized (
  select log.type, log.user_id, log.created_at, log.meta_data
  from public.logs log
  where log.type in (
      'career_click_action_item',
      'career_action_item_sent',
      'career_click_similar_opportunity_open_detail',
      'career_click_company_job_open_detail',
      'career_click_company_job_save',
      'career_click_reviewed_open',
      'career_click_reviewed_role_open',
      'career_click_reviewed_company_open',
      'career_click_reviewed_role_positive',
      'career_click_posting_positive',
      'career_click_posting_apply',
      'career_click_company_follow'
    )
    and log.created_at >= $1::timestamptz
    and log.created_at < $2::timestamptz
),
events as (
  select
    case log.type
      when 'career_click_action_item' then 'actionItemClickers'
      when 'career_action_item_sent' then 'actionItemSenders'
      when 'career_click_similar_opportunity_open_detail' then 'similarClickers'
      when 'career_click_company_job_open_detail' then 'companyJobClickers'
      when 'career_click_company_job_save' then 'companyJobFeedbackers'
      when 'career_click_reviewed_open' then 'reviewedOpeners'
      when 'career_click_reviewed_role_positive' then 'reviewedFeedbackers'
      else 'reviewedClickers'
    end as event,
    log.user_id,
    log.created_at
  from logs log
  where log.type not in ('career_click_posting_positive', 'career_click_posting_apply', 'career_click_company_follow')
  union all
  select 'similarFeedbackers', log.user_id, log.created_at
  from logs log
  where log.type in ('career_click_posting_positive', 'career_click_posting_apply')
    and ${OPENED_BEFORE("log", "career_click_similar_opportunity_open_detail", "roleId")}
  union all
  select 'reviewedFeedbackers', log.user_id, log.created_at
  from logs log
  where (
    log.type in ('career_click_posting_positive', 'career_click_posting_apply')
    and ${OPENED_BEFORE("log", "career_click_reviewed_role_open", "roleId")}
  ) or (
    log.type = 'career_click_company_follow'
    and ${OPENED_BEFORE("log", "career_click_reviewed_company_open", "companyId")}
  )
)
select distinct
  to_char(events.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  events.event as "event",
  events.user_id::text as "userId"
from events
join included_users users on users.user_id = events.user_id
order by 1, 2
`;

/**
 * 둘러보기, one row per (KST day, person) who did anything there that day (career_explore_events):
 * - viewed: 둘러보기 was on screen (view: the home's section came into view, or 전체 보기 opened). The screen records it
 *   once a day per surface, and again before any card press, so a person who pressed a card that day has a view.
 * - opened: pressed a card to read it (open).
 * - handed: handed Harper a card, the rule of career_explore_card_stats.handed_over and the home's 'N명이 맡겼어요': a
 *   chat card (message, reply) once its message reached the chat (sent), a screen card (call, Gmail, 검토한 기회) once
 *   시작하기 was pressed (start).
 * - hid: hid a card.
 * - sent: a card's message reached the chat. followedUp: the person sent another chat turn within 24 hours of one of
 *   those messages; a turn that is itself a card's message does not count. Read up to now, so recent days can rise.
 * The 24-hour lookup walks talent_messages_user_created_all_idx (user_id, created_at) for the few people who sent one.
 */
export const UPDATE_METRICS_EXPLORE_SQL = String.raw`
with ${BASE_CTES},
events as materialized (
  select
    event.talent_id,
    event.event,
    event.message_id,
    card.action,
    to_char(event.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as day
  from public.career_explore_events event
  join included_users users on users.user_id = event.talent_id
  left join public.career_explore_cards card on card.id = event.card_id
  where event.event in ('view', 'open', 'start', 'sent', 'hide')
    and event.created_at >= $1::timestamptz
    and event.created_at < $2::timestamptz
),
card_messages as materialized (
  select event.message_id
  from public.career_explore_events event
  where event.event = 'sent'
    and event.message_id is not null
    and event.created_at >= $1::timestamptz
),
followed as materialized (
  select distinct events.talent_id, events.day
  from events
  join public.talent_messages sent on sent.id = events.message_id
  where events.event = 'sent'
    and exists (
      select 1
      from public.talent_messages turn
      where turn.user_id = sent.user_id
        and turn.role = 'user'
        and coalesce(turn.message_type, 'chat') in ${CHAT_MESSAGE_TYPES}
        and turn.created_at > sent.created_at
        and turn.created_at <= sent.created_at + interval '24 hours'
        and turn.id not in (select card_messages.message_id from card_messages)
    )
)
select
  events.day as "day",
  events.talent_id::text as "userId",
  bool_or(events.event = 'view') as "viewed",
  bool_or(events.event = 'open') as "opened",
  coalesce(bool_or(
    (events.action = 'screen' and events.event = 'start') or (events.action <> 'screen' and events.event = 'sent')
  ), false) as "handed",
  bool_or(events.event = 'hide') as "hid",
  bool_or(events.event = 'sent') as "sent",
  bool_or(followed.talent_id is not null) as "followedUp"
from events
left join followed on followed.talent_id = events.talent_id and followed.day = events.day
group by 1, 2
order by 1, 2
`;

/**
 * 둘러보기 per card, one row per (KST day, card, person) for the 카드별 table:
 * - shownHome: the card was on the home that day: a home view listed it (detail.cards), or the person opened, started,
 *   hid or sent it from the home. 전체 보기 shows every card, so only the home says which card a person saw.
 * - openedHome: opened it from the home. opened: opened it anywhere. handed: handed it over (the rule of
 *   UPDATE_METRICS_EXPLORE_SQL). hid: hid it.
 */
export const UPDATE_METRICS_EXPLORE_CARDS_SQL = String.raw`
with ${BASE_CTES},
events as materialized (
  select
    event.talent_id,
    event.card_id,
    event.event,
    event.surface,
    event.detail,
    card.action,
    to_char(event.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as day
  from public.career_explore_events event
  join included_users users on users.user_id = event.talent_id
  left join public.career_explore_cards card on card.id = event.card_id
  where event.event in ('view', 'open', 'start', 'sent', 'hide')
    and event.created_at >= $1::timestamptz
    and event.created_at < $2::timestamptz
),
card_events as (
  select events.talent_id, events.day, shown.card_id, 'view' as event, events.surface, null::text as action
  from events
  cross join lateral jsonb_array_elements_text(
    case when jsonb_typeof(events.detail -> 'cards') = 'array' then events.detail -> 'cards' else '[]'::jsonb end
  ) shown(card_id)
  where events.event = 'view'
  union all
  select events.talent_id, events.day, events.card_id, events.event, events.surface, events.action
  from events
  where events.card_id is not null
)
select
  card_events.day as "day",
  card_events.card_id as "cardId",
  card_events.talent_id::text as "userId",
  bool_or(card_events.surface = 'home') as "shownHome",
  bool_or(card_events.event = 'open' and card_events.surface = 'home') as "openedHome",
  bool_or(card_events.event = 'open') as "opened",
  coalesce(bool_or(
    (card_events.action = 'screen' and card_events.event = 'start')
      or (card_events.action <> 'screen' and card_events.event = 'sent')
  ), false) as "handed",
  bool_or(card_events.event = 'hide') as "hid"
from card_events
group by 1, 2, 3
order by 1, 2, 3
`;

/** The 둘러보기 cards for the 카드별 table: title and status now, in the list's order. */
export const UPDATE_METRICS_EXPLORE_CARD_LIST_SQL = String.raw`
select card.id as "id", card.title as "title", card.status as "status"
from public.career_explore_cards card
left join public.career_explore_categories category on category.id = card.category_id
order by category.sort_order nulls last, card.sort_order nulls last, card.id
`;

/**
 * 대신 지원 the talent confirmed in [$1, $2), per KST day of the confirmation, and how many were submitted. The
 * application rules are /ops/metrics' own (confirmedApplicationCtes), so the days of a week add up to that week's
 * '대신지원 성공률' bars. $4 / $5: SUBMITTED_SENTENCE / NOT_SUBMITTED_SENTENCE (talentMetricsOverview.server.ts).
 */
export const UPDATE_METRICS_APPLICATIONS_SQL = String.raw`
with ${BASE_CTES},
${confirmedApplicationCtes({ notSubmitted: "$5", submitted: "$4" })}
select
  to_char(application.confirmed_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*)::int as "confirmed",
  count(*) filter (where application.submitted)::int as "submitted"
from applications application
where application.confirmed_at >= $1::timestamptz
  and application.confirmed_at < $2::timestamptz
group by 1
order by 1
`;

/**
 * Per KST day ($1, $2; $3 excluded emails):
 * - replySignups: signups finished by an email or chat reply instead of the form. Only that path
 *   (signupCompletion.server.ts) writes career_onboarding_submitted with completedBy; the form and the email onboarding
 *   seed write none.
 * - waitingUpdates: runs that took an introduction_waiting daily source (an introduction that reached the company and is
 *   still waiting on its decision, on the 3rd and 7th Korean day) and reached the person: the first visible chat message
 *   or sent mail that carries the run id, the rule /ops has used for background runs. Counted on that message's day;
 *   waitingActed: those the person acted on within 72 hours. Runs a local development environment put into this
 *   database are left out.
 * - profileViews: "회사가 프로필을 열어봤어요" rows (company_profile_viewed) on the candidate's activity.
 * Each part reads its own index or a small table: logs by type, talent_progress by kind, the daily sources (a few
 * hundred rows), and the run's conversation for its message.
 */
export const UPDATE_METRICS_EVENTS_SQL = String.raw`
with ${BASE_CTES},
reply_signups as (
  select log.created_at as happened_at
  from public.logs log
  join included_users users on users.user_id = log.user_id
  where log.type = 'career_onboarding_submitted'
    and log.meta_data ? 'completedBy'
    and log.created_at >= $1::timestamptz
    and log.created_at < $2::timestamptz
),
waiting_runs as materialized (
  select distinct run.id, run.talent_id, run.conversation_id, run.created_at
  from public.career_daily_sources source
  join included_users users on users.user_id = source.talent_id
  join public.opportunity_discovery_run run on run.id = source.run_id
  where source.source_kind = 'introduction_waiting'
    and source.available_at >= $1::timestamptz - interval '1 day'
    and source.available_at < $2::timestamptz
    and coalesce(run.trigger_payload -> 'agentInvocation' ->> 'executionEnvironment', 'production') not like 'development%'
),
waiting_updates as materialized (
  select waiting_runs.talent_id, contact.happened_at
  from waiting_runs
  cross join lateral (
    select min(message.created_at) as happened_at
    from public.talent_messages message
    where message.conversation_id = waiting_runs.conversation_id
      and message.role = 'assistant'
      and message.created_at >= waiting_runs.created_at
      and coalesce(message.payload ->> 'backgroundRunId', message.payload ->> 'discoveryRunId') = waiting_runs.id::text
      and coalesce(message.payload ->> 'hidden', 'false') <> 'true'
      and (message.message_type is distinct from 'mail' or message.payload ? 'sentAt')
  ) contact
  where contact.happened_at >= $1::timestamptz
    and contact.happened_at < $2::timestamptz
),
profile_views as (
  select progress.created_at as happened_at
  from public.talent_progress progress
  join included_users users on users.user_id = progress.talent_id
  where progress.kind = 'company_profile_viewed'
    and progress.created_at >= $1::timestamptz
    and progress.created_at < $2::timestamptz
),
events as (
  select 'reply_signup' as kind, happened_at, false as acted from reply_signups
  union all
  select
    'waiting_update',
    waiting_updates.happened_at,
    ${ACTED_AFTER("waiting_updates.talent_id", "waiting_updates.happened_at")}
  from waiting_updates
  union all
  select 'profile_view', happened_at, false from profile_views
)
select
  to_char(happened_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*) filter (where kind = 'reply_signup')::int as "replySignups",
  count(*) filter (where kind = 'waiting_update')::int as "waitingUpdates",
  count(*) filter (where kind = 'waiting_update' and acted)::int as "waitingActed",
  count(*) filter (where kind = 'profile_view')::int as "profileViews"
from events
group by 1
order by 1
`;

/** Whether `${recommendation}` is liked now; an exclusion because the person already applied counts as a like. */
const LIKED_NOW = (recommendation: string) => String.raw`case
  when lower(coalesce(${recommendation}.feedback, '')) in ('like', 'positive') then true
  when lower(coalesce(${recommendation}.feedback, '')) in ('dislike', 'negative')
    then position('${OPERATIONAL_OPPORTUNITY_FEEDBACK_REASON.AlreadyApplied}' in coalesce(${recommendation}.feedback_reason, '')) > 0
  else false
end`;

/** How long after the person's message a recommendation still belongs to the reply to it. */
const RECOMMENDATION_TURN_MINUTES = 30;
/** A reply is saved once its last tool ends; how long after the last recommendation it may still come. */
const REPLY_AFTER_RECOMMENDATION_MINUTES = 10;

/**
 * Replies in chat that carried recommendations, one row per reply, on the KST day of the person's message: how long
 * from that message until the reply ended, and how many of its recommendations are liked now.
 *
 * Read without opening reply payloads (a reply's payload holds its whole tool record, so reading them for the window
 * took a minute). A recommendation belongs to the person's latest message before it (within 30 minutes). Recommendations
 * saved while a run without the person was going (opportunity_discovery_run: 3-day runs, schedules, reviews) are not
 * chat replies. The reply is the first assistant chat row after the last of them: the final reply is appended when the
 * turn ends, after its tools, while a reply's preface comes before its tools. Messages the person sent while the reply
 * was running split its recommendations; parts that end at the same reply join, and its time runs from the earliest.
 * Only replies to what the person said in chat count (CHAT_MESSAGE_TYPES), and a reply they stopped does not.
 * Worker recommendations, links the person added and test-only Roles are left out.
 */
export const UPDATE_METRICS_RECOMMENDATION_TURNS_SQL = String.raw`
with ${BASE_CTES},
recommendations as materialized (
  select
    recommendation.talent_id,
    recommendation.recommended_at,
    ${LIKED_NOW("recommendation")} as liked
  from public.talent_opportunity_recommendation recommendation
  join included_users users on users.user_id = recommendation.talent_id
  where recommendation.recommended_at >= $1::timestamptz
    and recommendation.recommended_at < $2::timestamptz + interval '${RECOMMENDATION_TURN_MINUTES} minutes'
    and coalesce(recommendation.kind, '') not in ('worker', 'user_link_import')
    and not exists (select 1 from test_only_roles role where role.role_id = recommendation.role_id)
),
background_runs as materialized (
  select
    run.talent_id,
    coalesce(run.started_at, run.created_at) as started_at,
    coalesce(run.completed_at, run.updated_at) as ended_at
  from public.opportunity_discovery_run run
  where run.talent_id in (select talent_id from recommendations)
    and run.created_at >= $1::timestamptz - interval '1 day'
    and run.created_at < $2::timestamptz + interval '${RECOMMENDATION_TURN_MINUTES} minutes'
),
chat_recommendations as materialized (
  select recommendation.*
  from recommendations recommendation
  where not exists (
    select 1
    from background_runs run
    where run.talent_id = recommendation.talent_id
      and recommendation.recommended_at >= run.started_at
      and recommendation.recommended_at <= run.ended_at
  )
),
-- Everything the person sent (talent_messages_user_created_idx); a stop ends a reply rather than asking for one.
messages as materialized (
  select
    message.id,
    message.user_id,
    message.conversation_id,
    message.created_at,
    coalesce(message.message_type, 'chat') as message_type
  from public.talent_messages message
  where message.role = 'user'
    and message.created_at >= $1::timestamptz
    and message.created_at < $2::timestamptz
    and message.user_id in (select talent_id from chat_recommendations)
),
timeline as (
  select talent_id as user_id, recommended_at as at, liked, false as is_message
  from chat_recommendations
  union all
  select user_id, created_at, null, true
  from messages
  where message_type <> 'career_turn_stop'
),
attributed as (
  select
    user_id,
    at,
    liked,
    is_message,
    max(case when is_message then at end) over (
      partition by user_id order by at, is_message desc rows unbounded preceding
    ) as asked_at
  from timeline
),
parts as (
  select user_id, asked_at, max(at) as last_at, count(*) as recommendations, count(*) filter (where liked) as liked
  from attributed
  where not is_message
    and asked_at is not null
    and at < asked_at + interval '${RECOMMENDATION_TURN_MINUTES} minutes'
  group by 1, 2
),
asked as (
  select distinct on (parts.user_id, parts.asked_at)
    parts.*,
    message.conversation_id,
    message.message_type
  from parts
  join messages message on message.user_id = parts.user_id and message.created_at = parts.asked_at
  order by parts.user_id, parts.asked_at, message.id
),
replied as (
  select asked.*, reply.replied_at
  from asked
  cross join lateral (
    select min(reply.created_at) as replied_at
    from public.talent_messages reply
    where reply.conversation_id = asked.conversation_id
      and reply.message_type = 'chat'
      and reply.role = 'assistant'
      and reply.created_at >= asked.last_at
      and reply.created_at < asked.last_at + interval '${REPLY_AFTER_RECOMMENDATION_MINUTES} minutes'
  ) reply
  where reply.replied_at is not null
),
turns as (
  select
    user_id,
    replied_at,
    min(asked_at) as asked_at,
    (array_agg(message_type order by asked_at))[1] as message_type,
    sum(recommendations)::int as recommendations,
    sum(liked)::int as liked
  from replied
  group by 1, 2
)
select
  to_char(turns.asked_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  turns.user_id::text as "userId",
  (extract(epoch from turns.replied_at - turns.asked_at) / 60)::float8 as "minutes",
  turns.recommendations as "recommendations",
  turns.liked as "liked"
from turns
where turns.message_type in ${CHAT_MESSAGE_TYPES}
  and not exists (
    select 1
    from messages stop
    where stop.user_id = turns.user_id
      and stop.message_type = 'career_turn_stop'
      and stop.created_at > turns.asked_at
      and stop.created_at < turns.replied_at
  )
order by turns.asked_at
`;

/** How soon after the request a posting's form must show to count as shown for that request. */
export const APPLY_FORM_WINDOW_MINUTES = 60;

/**
 * 'Harper와 지원하기' on a posting (career_click_apply_with_harper with a Role; the company card's 연락하기 logs
 * the same event without one), one row per person and posting at its first click in [$1, $2), on that KST day. The
 * form for it is the first career_form after the click that names the Role (payload.relatedRefs); it shows with the
 * reply it was made in (presentationDeferred), so it shows when the first final reply after it was saved. Only a
 * form shown within 60 minutes counts. Submitted: the /ops/metrics application rules (confirmedApplicationCtes) for
 * that person and Role, at any time; a 회사 메일 application names no Role and is not matched.
 * $4 / $5: SUBMITTED_SENTENCE / NOT_SUBMITTED_SENTENCE (talentMetricsOverview.server.ts).
 */
export const UPDATE_METRICS_APPLY_REQUESTS_SQL = String.raw`
with ${BASE_CTES},
${confirmedApplicationCtes({ notSubmitted: "$5", submitted: "$4" })},
requests as materialized (
  select distinct on (log.user_id, role.role_id)
    log.user_id,
    role.role_id,
    log.created_at as requested_at
  from public.logs log
  join included_users users on users.user_id = log.user_id
  join public.company_roles role on role.role_id = case
    when pg_input_is_valid(log.meta_data ->> 'roleId', 'uuid') then (log.meta_data ->> 'roleId')::uuid
  end
  where log.type = 'career_click_apply_with_harper'
    and log.created_at >= $1::timestamptz
    and log.created_at < $2::timestamptz
    and not exists (select 1 from test_only_roles test where test.role_id = role.role_id)
  order by log.user_id, role.role_id, log.created_at
)
select
  to_char(requests.requested_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  requests.user_id::text as "userId",
  (extract(epoch from shown.shown_at - requests.requested_at) / 60)::float8 as "formMinutes",
  coalesce(application.submitted, false) as "submitted"
from requests
left join lateral (
  select form.created_at, form.conversation_id
  from public.talent_messages form
  where form.user_id = requests.user_id
    and form.message_type = 'career_form'
    and form.created_at >= requests.requested_at
    and form.created_at < requests.requested_at + interval '${APPLY_FORM_WINDOW_MINUTES} minutes'
    and exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(form.payload -> 'relatedRefs') = 'array' then form.payload -> 'relatedRefs' else '[]'::jsonb end
      ) ref
      where ref ->> 'type' = 'role' and ref ->> 'id' = requests.role_id::text
    )
  order by form.created_at
  limit 1
) form on true
left join lateral (
  select reply.created_at as shown_at
  from public.talent_messages reply
  where reply.conversation_id = form.conversation_id
    and reply.message_type = 'chat'
    and reply.role = 'assistant'
    and reply.created_at >= form.created_at
    and reply.created_at < requests.requested_at + interval '${APPLY_FORM_WINDOW_MINUTES} minutes'
    and reply.payload ? 'workCompletedAt'
  order by reply.created_at
  limit 1
) shown on true
left join applications application
  on application.user_id = requests.user_id
  and application.application_key = requests.role_id::text
order by requests.requested_at
`;
