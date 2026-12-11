-- /network 시험(정규직 밖 인력 요청): LinkedIn 구인 글을 보고 Harper가 먼저 메일을 보내고, 답장과 /network 요청을
-- 같은 대화로 이어받는다. /ops/gtm-plays 'Part-time 테스트' 탭이 읽는다. 코드: src/lib/network/outreach.
--
-- Ashley(#5)의 gtm_mails·gtm_agent_messages는 쓰지 않는다. 그 테이블은 campaign·author·decision 값이 Ashley에
-- 묶여 있고, Ashley의 5분 실행이 통째로 읽는다. 메일 발송(Resend)과 답장 수신(email_inbound_events →
-- email_reply_jobs → 큐)은 기존 것을 그대로 쓰고, 이 대화만 아래 세 테이블에 둔다.
--
--   network_posts    treg로 찾은 LinkedIn 글 한 줄(글 주소가 키). 모델이 읽은 구분·요약과 찾은 메일 주소.
--   network_threads  상대 한 곳과의 대화 한 줄. 답장 주소(network+<reply_token>@답장 도메인)와 메일 속 링크의
--                    코드(/network?d=<code>), 그 링크로 열리는 요청 초안(draft), 목록에 보일 첫 시각들.
--   network_events   대화에서 일어난 일을 시간순으로: 보낸 메일(mail_out), 받은 메일(mail_in), /network 제출(form),
--                    열람(open), 링크 방문(visit), 버튼 누름(cta), 반송(bounce), 수신거부(stop), 실패(error).
--                    보낸 메일의 meta.covers는 그 메일이 읽고 답한 메일·제출의 id다(무엇이 아직 답을 기다리는지).
--                    dedupe_key로 같은 일을 한 번만 적는다(다시 시도된 답장 job, 다시 온 webhook).
--
-- 값의 종류는 코드가 정한다. 여기에는 check 제약을 두지 않는다(harper_beta/AGENTS.md 개발시 주의사항 1).

create table if not exists public.network_posts (
  id uuid primary key default gen_random_uuid(),
  url text not null,
  author_name text,
  author_headline text,
  author_url text,
  content text not null default '',
  posted_at timestamptz,
  search_query text,
  seeks_people boolean,
  category text,
  poster text,
  organization text,
  roles text,
  location text,
  korea boolean,
  summary text,
  emails text[] not null default '{}',
  email_lookup jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists network_posts_url_key on public.network_posts (url);
create index if not exists network_posts_listing_idx on public.network_posts (seeks_people, posted_at desc nulls last);

create table if not exists public.network_threads (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text,
  company text,
  origin text not null,
  post_id uuid references public.network_posts (id) on delete set null,
  code text,
  draft jsonb,
  reply_token text not null,
  status text not null default 'active',
  note text,
  slack_ts text,
  sent_by uuid,
  first_sent_at timestamptz,
  opened_at timestamptz,
  visited_at timestamptz,
  cta_at timestamptz,
  submitted_at timestamptz,
  replied_at timestamptz,
  stopped_at timestamptz,
  last_event_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- 답장 주소와 링크 코드는 대화 하나를 가리킨다.
create unique index if not exists network_threads_reply_token_key on public.network_threads (reply_token);
create unique index if not exists network_threads_code_key on public.network_threads (code) where code is not null;
create index if not exists network_threads_email_idx on public.network_threads (lower(email), created_at desc);
create index if not exists network_threads_post_idx on public.network_threads (post_id) where post_id is not null;
create index if not exists network_threads_recent_idx on public.network_threads (last_event_at desc);

create table if not exists public.network_events (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.network_threads (id) on delete cascade,
  type text not null,
  subject text,
  body text,
  meta jsonb not null default '{}'::jsonb,
  dedupe_key text,
  created_at timestamptz not null default now()
);
create unique index if not exists network_events_dedupe_key on public.network_events (dedupe_key) where dedupe_key is not null;
create index if not exists network_events_thread_idx on public.network_events (thread_id, created_at);
-- 열람·반송 webhook이 Resend 메일 id로 보낸 메일을 찾는다.
create index if not exists network_events_resend_idx on public.network_events ((meta ->> 'resendId'))
  where type = 'mail_out' and meta ? 'resendId';

alter table public.network_posts enable row level security;
alter table public.network_threads enable row level security;
alter table public.network_events enable row level security;
revoke all on public.network_posts, public.network_threads, public.network_events from public, anon, authenticated;

grant all on public.network_posts, public.network_threads, public.network_events to service_role;
