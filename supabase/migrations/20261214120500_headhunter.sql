-- AI 헤드헌터(harper_beta/headhunter)의 저장소. 설계: docs/headhunter-harness-ko.md.
--
-- 실행기(headhunter/src, 깨우기를 돌리는 오래 사는 프로세스)와 웹 앱(src/lib/headhunter: 접수 화면, 답장 메일,
-- Slack, 팀 화면)이 같은 표를 쓴다. Harper(모델)는 이 표를 직접 읽지 못한다. 실행기가 깨우기마다 필요한 파일과
-- 기록을 작업 폴더로 꺼내 주고, 바깥에 닿는 일은 도구를 거쳐 여기에 적힌다.
--
--   headhunter_searches   건 하나(회사 하나의 채용 한 건). contacts(이름·주소)와 답장 주소 토큰은 시스템만 안다.
--   headhunter_people     사람 하나(사람마다 책상 하나). 주소·프로필 주소, 수신거부, Career 가입자와의 연결.
--   headhunter_links      건과 사람 사이: 언제 열었고, 그 사람이 회사에 무엇을 알려도 된다고 했는지(consent).
--   headhunter_events     책상을 깨우는 일: 요청, 바깥에서 온 글, 메모, 걸어 둔 깨우기. quiet는 다른 이유로
--                         깰 때 함께 들어가고 혼자서는 깨우지 않는 메모.
--   headhunter_messages   주고받은 글 전부(메일·Slack·팀). delivery: held(팀 검토 대기), queued(보낼 차례),
--                         sending, sent, failed, bounced, discarded. 주소와 메일 id는 시스템 칸이다.
--   headhunter_wakes      깨우기 한 번의 입력·도구 호출·결론·비용. finished_at이 비면 끝나지 못한 깨우기다.
--   headhunter_prompts    시스템 프롬프트 원문(깨우기는 해시로 가리킨다).
--   headhunter_files      책상의 .md 파일(경로 하나에 글 하나). thread.md·log.md처럼 기록에서 만드는 파일은 없다.
--   headhunter_file_history  파일이 바뀔 때마다 이전 글. 팀 화면이 STATUS.md가 어떻게 바뀌었는지 보여 준다.
--   headhunter_desks      책상마다 마지막 결론과 실행 임대(lease). 임대가 같은 책상을 두 실행기가 동시에 깨우지 못하게 한다.
--   headhunter_intakes    접수 화면에서 온 요청. 회사 메일의 링크를 누르면(verified_at) 건이 열린다.
--   headhunter_lookups    연락처 찾기 기록(어디서, 찾았는지, 비용). 같은 프로필에 다시 돈을 쓰지 않는다.
--   headhunter_slack_channels  건과 이어진 Slack 채널.
--
-- 값의 종류는 코드가 정한다. check 제약을 두지 않는다(harper_beta/AGENTS.md 개발시 주의사항 1).
-- id가 'e12', 'm34', 'w5' 같은 글자인 것은 모델이 도구 인자와 기록에서 그대로 읽고 쓰기 때문이다.

create sequence if not exists public.headhunter_seq;

create table if not exists public.headhunter_searches (
  id text primary key,
  company text not null,
  contacts jsonb not null default '[]'::jsonb,
  origin text not null,
  intake_id uuid,
  reply_token text not null,
  suppressed_at timestamptz,
  suppressed_reason text,
  closed_at timestamptz,
  created_at timestamptz not null
);
create unique index if not exists headhunter_searches_reply_token_key on public.headhunter_searches (reply_token);

create table if not exists public.headhunter_people (
  id text primary key,
  name text not null,
  emails text[] not null default '{}',
  refs text[] not null default '{}',
  reply_token text not null,
  suppressed_at timestamptz,
  suppressed_reason text,
  talent_id uuid,
  created_at timestamptz not null
);
create unique index if not exists headhunter_people_reply_token_key on public.headhunter_people (reply_token);
create index if not exists headhunter_people_emails_idx on public.headhunter_people using gin (emails);
create index if not exists headhunter_people_created_idx on public.headhunter_people (created_at);

create table if not exists public.headhunter_links (
  search_id text not null references public.headhunter_searches (id) on delete cascade,
  person_id text not null references public.headhunter_people (id) on delete cascade,
  opened_at timestamptz not null,
  consent jsonb,
  primary key (search_id, person_id)
);
create index if not exists headhunter_links_person_idx on public.headhunter_links (person_id);

create table if not exists public.headhunter_events (
  id text primary key,
  desk text not null,
  due_at timestamptz not null,
  kind text not null,
  from_label text not null,
  body text not null default '',
  status text not null default 'pending',
  quiet boolean not null default false,
  attempts integer not null default 0,
  wake_id text,
  message_id text,
  created_at timestamptz not null
);
create index if not exists headhunter_events_due_idx on public.headhunter_events (due_at) where status = 'pending';
create index if not exists headhunter_events_desk_idx on public.headhunter_events (desk, status);

create table if not exists public.headhunter_messages (
  id text primary key,
  ts timestamptz not null,
  desk text not null,
  dir text not null,
  party text not null,
  who text not null,
  channel text not null,
  subject text,
  body text not null,
  wake_id text,
  delivery text,
  intro_for text,
  to_emails text[] not null default '{}',
  cc_emails text[] not null default '{}',
  from_email text,
  provider_id text,
  rfc_message_id text,
  in_reply_to text,
  delivery_detail text,
  delivered_at timestamptz,
  -- when a runner took it to send (delivery 'sending')
  claimed_at timestamptz,
  released_by text,
  dedupe_key text,
  meta jsonb not null default '{}'::jsonb
);
create index if not exists headhunter_messages_desk_idx on public.headhunter_messages (desk, ts);
create index if not exists headhunter_messages_intro_idx on public.headhunter_messages (intro_for, ts) where intro_for is not null;
create index if not exists headhunter_messages_delivery_idx on public.headhunter_messages (delivery) where delivery in ('held', 'queued', 'sending');
create index if not exists headhunter_messages_provider_idx on public.headhunter_messages (provider_id) where provider_id is not null;
create unique index if not exists headhunter_messages_dedupe_key on public.headhunter_messages (dedupe_key) where dedupe_key is not null;

create table if not exists public.headhunter_wakes (
  id text primary key,
  desk text not null,
  at timestamptz not null,
  model text not null,
  system_hash text,
  events jsonb not null default '[]'::jsonb,
  prompt text,
  steps jsonb not null default '[]'::jsonb,
  conclusion text not null default '',
  ended text,
  turns integer not null default 0,
  cost_usd numeric not null default 0,
  usage jsonb,
  runner text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists headhunter_wakes_desk_idx on public.headhunter_wakes (desk, at);
create index if not exists headhunter_wakes_started_idx on public.headhunter_wakes (started_at desc);

create table if not exists public.headhunter_prompts (
  hash text primary key,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.headhunter_files (
  path text primary key,
  body text not null,
  updated_at timestamptz not null,
  wake_id text
);

create table if not exists public.headhunter_file_history (
  id bigint generated always as identity primary key,
  path text not null,
  body text,
  replaced_at timestamptz not null,
  wake_id text
);
create index if not exists headhunter_file_history_path_idx on public.headhunter_file_history (path, id desc);

create table if not exists public.headhunter_desks (
  desk text primary key,
  last_wake_at timestamptz,
  last_conclusion text,
  lease_holder text,
  lease_until timestamptz
);

create table if not exists public.headhunter_intakes (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text,
  company text,
  request text not null,
  token_hash text not null,
  ip_hash text,
  local_id text,
  mail_id text,
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  search_id text references public.headhunter_searches (id) on delete set null
);
create unique index if not exists headhunter_intakes_token_key on public.headhunter_intakes (token_hash);
create index if not exists headhunter_intakes_email_idx on public.headhunter_intakes (email, created_at desc);

create table if not exists public.headhunter_lookups (
  id bigint generated always as identity primary key,
  ref text not null,
  name text,
  source text not null,
  found boolean not null,
  cost_usd numeric not null default 0,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index if not exists headhunter_lookups_ref_idx on public.headhunter_lookups (ref, at desc);

create table if not exists public.headhunter_slack_channels (
  channel_id text primary key,
  team_id text,
  -- 봇이 들어왔지만 어느 건의 채널인지 정하지 못하면 비어 있고, 팀이 팀 화면에서 잇는다.
  search_id text references public.headhunter_searches (id) on delete cascade,
  name text,
  bound_by text,
  bound_at timestamptz
);
create index if not exists headhunter_slack_channels_search_idx on public.headhunter_slack_channels (search_id);

alter table public.headhunter_searches enable row level security;
alter table public.headhunter_people enable row level security;
alter table public.headhunter_links enable row level security;
alter table public.headhunter_events enable row level security;
alter table public.headhunter_messages enable row level security;
alter table public.headhunter_wakes enable row level security;
alter table public.headhunter_prompts enable row level security;
alter table public.headhunter_files enable row level security;
alter table public.headhunter_file_history enable row level security;
alter table public.headhunter_desks enable row level security;
alter table public.headhunter_intakes enable row level security;
alter table public.headhunter_lookups enable row level security;
alter table public.headhunter_slack_channels enable row level security;
revoke all on public.headhunter_searches, public.headhunter_people, public.headhunter_links, public.headhunter_events,
  public.headhunter_messages, public.headhunter_wakes, public.headhunter_prompts, public.headhunter_files,
  public.headhunter_file_history, public.headhunter_desks, public.headhunter_intakes, public.headhunter_lookups,
  public.headhunter_slack_channels from public, anon, authenticated;
revoke all on sequence public.headhunter_seq from public, anon, authenticated;
grant all on public.headhunter_searches, public.headhunter_people, public.headhunter_links, public.headhunter_events,
  public.headhunter_messages, public.headhunter_wakes, public.headhunter_prompts, public.headhunter_files,
  public.headhunter_file_history, public.headhunter_desks, public.headhunter_intakes, public.headhunter_lookups,
  public.headhunter_slack_channels to service_role;
grant usage, select on sequence public.headhunter_seq to service_role;
