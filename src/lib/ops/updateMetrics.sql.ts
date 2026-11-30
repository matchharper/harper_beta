// Read-only SQL behind /ops/update-metrics (배포 후 실험중인 지표). 화면 원칙은 updateMetrics.ts 맨 위 주석에 있다.
// Shared parameters: $1 window start, $2 window end (timestamptz), $3 excluded email terms.
// The people and test-only Role rules match /ops/metrics (talentMetricsOverview.sql.ts).
// Rows that count per day carry their KST date (`day`); the screen adds days into weeks itself.

import { OPERATIONAL_OPPORTUNITY_FEEDBACK_REASON } from "@/lib/career/opportunityFeedbackSignals";
import { CAREER_REPLY_UNSEEN_TRIGGER } from "@/lib/career/background/unseenReply";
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
 * 비용·시간 come from UPDATE_METRICS_LLM_USAGE_SQL.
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
  select message.user_id, min(message.created_at) as first_chat_at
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
  (
    select min(log.created_at)
    from public.logs log
    where log.type = 'career_onboarding_submitted' and log.user_id = signups.user_id
  ) as "onboardingSubmittedAt",
  (
    select min(integration.created_at)
    from public.talent_integrations integration
    where integration.talent_id = signups.user_id and integration.provider = 'gmail'
  ) as "gmailAt",
  gmail_proposals.proposed_at as "gmailProposedAt",
  (
    select min(log.created_at)
    from public.logs log
    where log.type = 'career_click_apply_with_harper' and log.user_id = signups.user_id
  ) as "applyWithHarperAt",
  coalesce(recommendations.received, 0)::int as "recommendations3d",
  coalesce(recommendations.liked, 0)::int as "liked3d",
  coalesce(recommendations.disliked, 0)::int as "disliked3d"
from signups
left join recommendations on recommendations.talent_id = signups.user_id
left join gmail_proposals on gmail_proposals.user_id = signups.user_id
left join first_chats on first_chats.user_id = signups.user_id
order by signups.created_at
`;

/**
 * 비용·시간 of the talents who signed up in [$1, $2): llm_logs for that talent in the first 3 days, without the
 * per-tool attribution rows (they repeat the parent call's cost). Talents with no calls have no row.
 * llm_logs rows are wide, so the heap pages read decide the time: each signup reads only its own first 3 days
 * through llm_logs_user_key_created_idx, not every call it made in the window.
 */
export const UPDATE_METRICS_LLM_USAGE_SQL = String.raw`
with ${BASE_CTES},
signups as materialized (
  select users.user_id, users.created_at
  from included_users users
  where users.created_at >= $1::timestamptz
    and users.created_at < $2::timestamptz
)
select
  signups.user_id::text as "userId",
  coalesce(sum(log.estimated_cost_usd), 0)::float8 as "costUsd3d",
  coalesce(sum(
    case when (log.meta ->> 'elapsedMs') ~ '^[0-9]+(\.[0-9]+)?$' then (log.meta ->> 'elapsedMs')::numeric end
  ), 0)::float8 as "llmMs3d"
from signups
join public.llm_logs log
  on coalesce(log.user_id::text, log.meta ->> 'userId') = signups.user_id::text
  and log.created_at >= signups.created_at
  and log.created_at < signups.created_at + interval '3 days'
where coalesce(log.meta ->> 'costKind', '') <> 'attribution'
group by signups.user_id
`;

/**
 * Recommendations made outside the Worker's scheduled runs, per KST day: all of them and those that are not an official
 * posting — a company itself (company_workspace_id) or a hiring post (company_roles.information.hiringPost).
 */
export const UPDATE_METRICS_RECOMMENDATIONS_SQL = String.raw`
with ${BASE_CTES},
-- Few Roles are hiring posts: list them once instead of opening every recommended Role.
hiring_post_roles as materialized (
  select role.role_id
  from public.company_roles role
  where jsonb_typeof(role.information -> 'hiringPost') = 'object'
),
recommendations as materialized (
  select
    recommendation.talent_id,
    recommendation.recommended_at,
    recommendation.company_workspace_id is not null or recommendation.opportunity_type = 'company' as is_company,
    hiring_post.role_id is not null as is_hiring_post
  from public.talent_opportunity_recommendation recommendation
  join included_users users on users.user_id = recommendation.talent_id
  left join hiring_post_roles hiring_post on hiring_post.role_id = recommendation.role_id
  where recommendation.recommended_at >= $1::timestamptz
    and recommendation.recommended_at < $2::timestamptz
    and coalesce(recommendation.kind, '') <> 'worker'
    and not exists (select 1 from test_only_roles test_role where test_role.role_id = recommendation.role_id)
)
select
  to_char(recommended_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*)::int as "total",
  count(*) filter (where coalesce(is_company, false))::int as "company",
  count(*) filter (where coalesce(is_hiring_post, false) and not coalesce(is_company, false))::int as "hiringPost"
from recommendations
group by 1
order by 1
`;

/**
 * Browsers that saw the candidate landing (/ logs landing_stats_exposure; other pages do not) in [$1, $2), at their
 * first exposure in the window, and when that browser signed up (career_signup_completed carries the landing id).
 */
export const UPDATE_METRICS_LANDING_SQL = String.raw`
with visits as (
  select local_id, min(created_at) as first_seen_at
  from public.landing_logs
  where type = 'landing_stats_exposure'
    and local_id is not null
    and created_at >= $1::timestamptz
    and created_at < $2::timestamptz
  group by local_id
),
signups as (
  select log.meta_data ->> 'landingLocalId' as local_id, log.created_at
  from public.logs log
  where log.type = 'career_signup_completed'
    and log.created_at >= $1::timestamptz
    and nullif(log.meta_data ->> 'landingLocalId', '') is not null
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
 * follow (career_click_company_follow, companyId). A 할 일 reaching chat is logged by the chat route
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
 * The Career chat model's replies per KST day ($1, $2; $3 excluded emails). One reply is one requestId of the chat
 * model's own call rows (career/chat:assistant); the per-tool attribution rows repeat the same responses and are left
 * out. Background runs log under another label, so these are replies to a person's message.
 */
export const UPDATE_METRICS_CHAT_REPLIES_SQL = String.raw`
with ${BASE_CTES},
calls as (
  select
    log.created_at,
    log.meta ->> 'requestId' as request_id,
    coalesce(log.estimated_cost_usd, 0) as cost_usd,
    case when (log.meta -> 'costBreakdown' ->> 'cacheWriteCostUsd') ~ '^[0-9.eE+-]+$'
      then (log.meta -> 'costBreakdown' ->> 'cacheWriteCostUsd')::numeric else 0 end as cache_write_usd
  from public.llm_logs log
  join included_users users on users.user_id::text = coalesce(log.user_id::text, log.meta ->> 'userId')
  where log.created_at >= $1::timestamptz
    and log.created_at < $2::timestamptz
    and log.source = 'career/chat'
    and log.meta ->> 'label' = 'career/chat:assistant'
    and coalesce(log.meta ->> 'costKind', '') <> 'attribution'
)
select
  to_char(created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(distinct request_id)::int as "replies",
  count(*)::int as "calls",
  sum(cost_usd)::float8 as "costUsd",
  sum(cache_write_usd)::float8 as "cacheWriteUsd"
from calls
group by 1
order by 1
`;

/**
 * Background runs that ended per KST day. 3-day runs (career_schedule_due) and whether one reached the person: a
 * visible chat message or a sent email that carries the run id (backgroundRunId in the Harper runtime, discoveryRunId
 * in the previous one), then whether they acted within 72 hours of the first one. Nightly memory reviews too.
 * Runs a local development environment put into this database carry its marker and are left out.
 */
export const UPDATE_METRICS_BACKGROUND_RUNS_SQL = String.raw`
with ${BASE_CTES},
runs as materialized (
  select run.id, run.talent_id, run.trigger, run.completed_at
  from public.opportunity_discovery_run run
  join included_users users on users.user_id = run.talent_id
  where run.trigger in ('career_schedule_due', 'career_memory_review')
    and run.status = 'completed'
    and run.completed_at >= $1::timestamptz
    and run.completed_at < $2::timestamptz
    and coalesce(run.trigger_payload -> 'agentInvocation' ->> 'executionEnvironment', 'production') not like 'development%'
),
-- Read the messages that carry a run id first (a day around the window covers a run saving its message before it
-- ends), then match them to runs by id: going from each run to the person's messages took most of the time.
run_messages as (
  select
    coalesce(message.payload ->> 'backgroundRunId', message.payload ->> 'discoveryRunId') as run_id,
    min(message.created_at) as contacted_at
  from public.talent_messages message
  where message.role = 'assistant'
    and message.created_at >= $1::timestamptz - interval '1 day'
    and message.created_at < $2::timestamptz + interval '1 day'
    and coalesce(message.payload ->> 'backgroundRunId', message.payload ->> 'discoveryRunId') is not null
    and coalesce(message.payload ->> 'hidden', 'false') <> 'true'
    and (message.message_type is distinct from 'mail' or message.payload ? 'sentAt')
  group by 1
),
contacts as (
  select runs.id, runs.talent_id, run_messages.contacted_at
  from runs
  join run_messages on run_messages.run_id = runs.id::text
  where runs.trigger = 'career_schedule_due'
)
select
  to_char(runs.completed_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*) filter (where runs.trigger = 'career_schedule_due')::int as "periodicRuns",
  count(contacts.id)::int as "periodicContacts",
  count(contacts.id) filter (
    where ${ACTED_AFTER("contacts.talent_id", "contacts.contacted_at")}
  )::int as "periodicActed",
  count(*) filter (where runs.trigger = 'career_memory_review')::int as "memoryReviews"
from runs
left join contacts on contacts.id = runs.id
group by 1
order by 1
`;

/** Work Harper delegated per KST day, and the minutes the finished ones took (local development work left out). */
export const UPDATE_METRICS_DELEGATED_WORK_SQL = String.raw`
with ${BASE_CTES},
works as (
  select work.created_at, work.status, work.updated_at
  from public.talent_external_operations work
  join included_users users on users.user_id = work.user_id
  where work.kind = 'delegated_work'
    and work.created_at >= $1::timestamptz
    and work.created_at < $2::timestamptz
    and coalesce(work.request ->> 'execution_environment', 'production') not like 'development%'
)
select
  to_char(created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as "day",
  count(*)::int as "works",
  count(*) filter (where status = 'completed')::int as "finished",
  coalesce(sum(extract(epoch from updated_at - created_at) / 60) filter (where status = 'completed'), 0)::float8 as "finishedMinutes"
from works
group by 1
order by 1
`;
