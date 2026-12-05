import { BOT_USER_AGENT_PATTERN } from "@/lib/ops/officialJobsConversion";

/**
 * Harper numbers of the board's pages, read once per sync (store.server.ts) and kept with the LinkedIn numbers, so
 * both sides of the board are as of the same time. Read-only; run by hand against production to check a number.
 *
 * $1 text[]: the pages (official_jobs.slug) · $2: excluded emails, comma-separated (full address or "@domain",
 * excludedEmailParam) · $3 timestamptz: the sync time, the end of every count.
 *
 * - 도착: a browser's first view or apply click of a page that came from LinkedIn (referrer or the LinkedIn app's user
 *   agent), by KST day. Crawlers and browsers that signed in with an excluded email are left out.
 * - 가입: an account created at or after the browser's first arrival on that page, linked the /ops/jobs way (the
 *   browser's own signed-in rows, or a login_email row under its id or a lid alias it handed to another browser).
 * - 맡김: the /ops/metrics rule: 'Harper와 지원하기', an internal connection request, a confirmed application by Harper,
 *   or an introduction sent to a company, any time after the account was created (up to $3).
 * - q · qm: signups less than 3 days old at $3, and how many of those already delegated (the rate leaves them out).
 * - multi_arrivals · multi_signups: browsers and people counted on more than one page, so group and total rows
 *   count them once. A sign-up carries whether it delegated and whether it is under 3 days old, so the rows that count a
 *   person once also count them once in q · qm.
 */
const excluded = (email: string) =>
  `(lower(btrim(${email})) = any(string_to_array($2::text, ',')) or ` +
  `'@' || split_part(lower(btrim(${email})), '@', 2) = any(string_to_array($2::text, ',')))`;

export const LINKEDIN_BOARD_HARPER_SQL = `
with pages as (select unnest($1::text[]) as slug),
v as (
  select e.job_slug as slug, e.anonymous_id, e.user_id, e.created_at, e.user_email
  from public.official_job_events e
  join pages p on p.slug = e.job_slug
  where e.event_type in ('job_detail_view', 'job_apply_click')
    and e.created_at <= $3::timestamptz
    and (coalesce(e.referrer, '') ilike '%linkedin%' or coalesce(e.user_agent, '') ilike '%linkedin%')
    and coalesce(e.user_agent, '') !~* '${BOT_USER_AGENT_PATTERN}'
),
excluded_browsers as (
  select distinct v.anonymous_id from v where v.anonymous_id is not null and ${excluded("v.user_email")}
),
bf as (
  select v.slug, v.anonymous_id, min(v.created_at) as first_seen
  from v
  where v.anonymous_id is not null
    and not exists (select 1 from excluded_browsers x where x.anonymous_id = v.anonymous_id)
  group by 1, 2
),
uf as (
  select v.slug, v.user_id, min(v.created_at) as first_seen
  from v
  where v.user_id is not null
  group by 1, 2
),
keys as (
  select b.slug, b.anonymous_id, b.anonymous_id as key from bf b
  union
  select b.slug, b.anonymous_id, s.metadata->>'lid'
  from public.official_job_events s
  join bf b on b.anonymous_id = s.anonymous_id
  where s.event_type in ('jobs_login_step', 'job_onescreen_step')
    and coalesce(s.metadata->>'lid', '') not in ('', s.anonymous_id)
),
linked as (
  select u.slug, tu.user_id, tu.email, tu.created_at as account_at, u.first_seen
  from uf u
  join public.talent_users tu on tu.user_id::text = u.user_id
  union all
  select k.slug, tu.user_id, tu.email, tu.created_at, b.first_seen
  from keys k
  join bf b on b.slug = k.slug and b.anonymous_id = k.anonymous_id
  join public.landing_logs ll on ll.local_id = k.key and ll.type like 'login_email:%'
  join public.talent_users tu on lower(btrim(tu.email)) = lower(btrim(split_part(ll.type, ':', 2)))
),
su as (
  select l.slug, l.user_id, min(l.account_at) as account_at
  from linked l
  where l.account_at >= l.first_seen
    and l.account_at <= $3::timestamptz
    and not coalesce(${excluded("l.email")}, false)
  group by 1, 2
),
bound as (
  select (e.result->>'operation_id') as id
  from public.talent_external_operations e
  where e.kind = 'work_effect' and e.result->>'operation_id' ~ '^[0-9a-f-]{36}$'
),
dl as (
  select s.slug, s.user_id, s.account_at,
    (exists (
      select 1 from public.logs l
      where l.user_id = s.user_id
        and l.type in ('career_click_apply_with_harper', 'career_click_history_submit_internal_connection_acceptance')
        and l.created_at >= s.account_at and l.created_at <= $3::timestamptz
    ) or exists (
      select 1 from public.agent_contact_messages c
      where c.talent_id = s.user_id and c.direction = 'to_company' and c.id = c.root_id
        and coalesce(c.source->>'legacyCorrespondence', '') <> 'true'
        and c.created_at >= s.account_at and c.created_at <= $3::timestamptz
    ) or exists (
      select 1 from public.talent_external_operations o
      where o.user_id = s.user_id and o.created_at >= s.account_at and o.created_at <= $3::timestamptz
        and (
          (o.kind = 'browser_run' and jsonb_typeof(o.request->'role_refs') = 'array'
            and jsonb_array_length(o.request->'role_refs') > 0
            and (o.request->>'mode' = 'execute' or o.id::text in (select id from bound)))
          or (o.kind = 'email_send' and o.id::text in (select id from bound))
        )
    )) as dlg,
    s.account_at > $3::timestamptz - interval '3 days' as recent
  from su s
),
arr as (
  select slug, to_char((first_seen at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as d, count(*)::int as n
  from bf group by 1, 2
),
sg as (
  select slug, to_char((account_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD') as d,
    count(*)::int as n,
    (count(*) filter (where dlg))::int as m,
    (count(*) filter (where recent))::int as q,
    (count(*) filter (where recent and dlg))::int as qm
  from dl group by 1, 2
),
daily as (
  select coalesce(a.slug, g.slug) as slug, coalesce(a.d, g.d) as d,
    coalesce(a.n, 0) as a, coalesce(g.n, 0) as s, coalesce(g.m, 0) as m, coalesce(g.q, 0) as q, coalesce(g.qm, 0) as qm
  from arr a full join sg g on g.slug = a.slug and g.d = a.d
),
ma as (
  select json_agg(json_build_array(slug, to_char((first_seen at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD')) order by first_seen) as l
  from bf group by anonymous_id having count(*) > 1
),
ms as (
  select json_agg(json_build_array(slug, to_char((account_at at time zone 'Asia/Seoul')::date, 'YYYY-MM-DD'),
    case when dlg then 1 else 0 end, case when recent then 1 else 0 end) order by slug) as l
  from dl group by user_id having count(*) > 1
)
select
  (select coalesce(json_agg(json_build_array(slug, d, a, s, m, q, qm) order by slug, d), '[]'::json) from daily) as daily,
  (select coalesce(json_agg(l), '[]'::json) from ma) as multi_arrivals,
  (select coalesce(json_agg(l), '[]'::json) from ms) as multi_signups
`;
