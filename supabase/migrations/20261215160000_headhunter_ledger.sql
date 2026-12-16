-- AI 헤드헌터: 회사가 누구에 대해 무엇을 들었는지와 그 뒤에 무슨 일이 있었는지, 그리고 팀 Slack 스레드.
-- 설계: docs/headhunter-harness-ko.md. 첫 표들은 20261214120500_headhunter.sql.
--
--   headhunter_ledger   한 건에서 한 사람에게 일어난 일을 한 줄씩 덧붙인다(고치지 않는다).
--     kind: calibration      방향을 맞추려고 공개 프로필을 보여 줌(연락 전)
--           recommendation   만나 보라고 소개함. forecast에 "회사가 좋다고 하면 만남까지 갈 가능성과 근거"
--           status           이미 아는 사람의 상황을 회사에 알림
--           wants_to_meet, passed, meeting_set, met, fell_through   회사의 결정과 만남의 결과
--           wants_in, turned_down, not_brought   후보의 답과, 후보는 원했지만 Harper가 잇지 않기로 한 것
--   headhunter_connections        건과 사람마다 한 줄. 양쪽이 무엇을 원했고 어떻게 끝났는지.
--   headhunter_connection_counts  그 합계. 회사가 원했는데 못 만난 것과 후보가 원했는데 못 만난 것을 따로 센다.
--     message_id가 있으면 그 메시지가 실제로 나갔을 때만 회사가 아는 것이다(보류·폐기는 headhunter_messages가 안다).
--     person_id는 Harper가 대화를 연 사람일 때만 있다. 나중에 대화가 열리면 ref로 잇는다.
--   headhunter_team_threads   책상(건)마다 팀 채널의 스레드 하나. 팀이 그 스레드에 답하면 책상이 깬다.

create table if not exists public.headhunter_ledger (
  id bigint generated always as identity primary key,
  at timestamptz not null,
  search_id text not null references public.headhunter_searches (id) on delete cascade,
  person_id text references public.headhunter_people (id) on delete set null,
  ref text not null,
  name text not null,
  kind text not null,
  body text not null default '',
  forecast text,
  message_id text,
  wake_id text
);
create index if not exists headhunter_ledger_search_idx on public.headhunter_ledger (search_id, at);
create index if not exists headhunter_ledger_ref_idx on public.headhunter_ledger (ref);

create table if not exists public.headhunter_team_threads (
  desk text primary key,
  channel text not null,
  ts text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists headhunter_team_threads_ts_key on public.headhunter_team_threads (channel, ts);

create or replace view public.headhunter_connections with (security_invoker = true) as
select l.search_id,
       coalesce(l.person_id, l.ref) as who,
       max(l.person_id) as person_id,
       (array_agg(l.name order by l.at desc, l.id desc))[1] as name,
       bool_or(l.kind = 'recommendation' and coalesce(m.delivery, 'sent') = 'sent') as recommended,
       bool_or(l.kind = 'wants_to_meet') as company_yes,
       bool_or(l.kind = 'wants_in') as person_yes,
       bool_or(l.kind = 'met') as met,
       (array_agg(l.kind order by l.at desc, l.id desc) filter (where l.kind in ('wants_in', 'turned_down')))[1] as person_answer,
       (array_agg(l.kind order by l.at desc, l.id desc) filter (where l.kind in ('passed', 'meeting_set', 'fell_through', 'not_brought')))[1] as stands
  from public.headhunter_ledger l
  left join public.headhunter_messages m on m.id = l.message_id
 group by l.search_id, coalesce(l.person_id, l.ref);

create or replace view public.headhunter_connection_counts with (security_invoker = true) as
select count(*) filter (where recommended)::int as recommended,
       count(*) filter (where company_yes)::int as company_yes,
       count(*) filter (where company_yes and met)::int as company_yes_met,
       count(*) filter (where company_yes and not met and (stands = 'fell_through' or stands = 'not_brought' or person_answer = 'turned_down'))::int as company_yes_lost,
       count(*) filter (where person_yes)::int as person_yes,
       count(*) filter (where person_yes and met)::int as person_yes_met,
       count(*) filter (where person_yes and not met and person_answer = 'turned_down')::int as person_changed_mind,
       count(*) filter (where person_yes and not met and person_answer = 'wants_in' and stands = 'passed')::int as person_yes_passed,
       count(*) filter (where person_yes and not met and person_answer = 'wants_in' and stands = 'not_brought')::int as person_yes_not_brought,
       count(*) filter (where person_yes and not met and person_answer = 'wants_in' and stands = 'fell_through')::int as person_yes_fell_through
  from public.headhunter_connections;

alter table public.headhunter_ledger enable row level security;
alter table public.headhunter_team_threads enable row level security;
revoke all on public.headhunter_ledger, public.headhunter_team_threads, public.headhunter_connections, public.headhunter_connection_counts from public, anon, authenticated;
grant all on public.headhunter_ledger, public.headhunter_team_threads to service_role;
grant select on public.headhunter_connections, public.headhunter_connection_counts to service_role;
