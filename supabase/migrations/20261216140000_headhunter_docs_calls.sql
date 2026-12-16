-- AI 헤드헌터: 상대가 고칠 수 있는 공유 문서와, Harper가 Google Meet에서 직접 하는 통화.
-- 설계: docs/headhunter-harness-ko.md. 규칙은 웹과 실행기가 같이 쓰는 src/lib/headhunter/shared.ts에 있다.
--
--   headhunter_docs          책상이 상대에게 보내는 마크다운 문서.
--     link_key     메시지에 실리는 링크. 처음 연 브라우저에 묶이고(browsers), 다른 브라우저는 상대의 메일 주소로 확인한다.
--     share_key    상대가 "링크가 있는 누구나"로 넓혔을 때(shared) 쓰는 링크.
--     seen_version Harper가 마지막으로 읽은 판. 그 뒤에 바뀐 것을 깰 때 보여 준다.
--     event_id     저장이 잦아들기를 기다리는 깨우기(저장할 때마다 5분 뒤로 밀린다).
--   headhunter_doc_versions  저장된 판.
--   headhunter_calls         Harper가 하는 통화 하나. 방과 준비한 글은 링크를 보내기 전에 만들어 둔다.
--     status: ready      아직 아무도 링크를 누르지 않음
--             joining    상대가 눌러 Harper를 Meet에 보내는 중
--             joined     Harper가 Meet에 들어가 상대를 기다림
--             live       대화 중
--             ended, cancelled
--     link_key     메시지에 실리는 링크. room_key는 Meet 안에서 도는 화면(/call/room)과 Recall 알림이 쓰고, 들어갈 때마다 새로 만든다.
--     present      Meet에 들어와 있는 사람(Harper 제외): 참가자 번호 → 이름
--     event_id     끝난 뒤의 깨우기. 시작 전에는 정한 시각에 오지 않았을 때의 깨우기.

create table if not exists public.headhunter_docs (
  id text primary key,
  desk text not null,
  title text not null,
  body text not null,
  version integer not null default 1,
  seen_version integer not null default 1,
  updated_by text not null,
  link_key text not null unique,
  share_key text not null unique,
  shared boolean not null default false,
  browsers text[] not null default '{}',
  confirm_hash text,
  confirm_expires_at timestamptz,
  event_id text,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index if not exists headhunter_docs_desk_idx on public.headhunter_docs (desk);

create table if not exists public.headhunter_doc_versions (
  doc_id text not null references public.headhunter_docs (id) on delete cascade,
  version integer not null,
  body text not null,
  saved_by text not null,
  saved_at timestamptz not null,
  primary key (doc_id, version)
);

create table if not exists public.headhunter_calls (
  id text primary key,
  desk text not null,
  with_whom text not null,
  language text not null,
  goal text not null,
  brief text not null,
  questions text not null,
  ending text not null,
  guide text not null,
  minutes integer not null,
  planned_at timestamptz,
  meet_url text not null,
  link_key text not null unique,
  room_key text unique,
  status text not null default 'ready',
  bot_id text,
  present jsonb not null default '{}'::jsonb,
  transcript jsonb not null default '[]'::jsonb,
  sessions integer not null default 0,
  started_at timestamptz,
  last_seen_at timestamptz,
  ended_at timestamptz,
  end_reason text,
  message_id text,
  event_id text,
  created_at timestamptz not null
);
create index if not exists headhunter_calls_desk_idx on public.headhunter_calls (desk);
create index if not exists headhunter_calls_open_idx on public.headhunter_calls (last_seen_at) where status in ('joining', 'joined', 'live');

alter table public.headhunter_docs enable row level security;
alter table public.headhunter_doc_versions enable row level security;
alter table public.headhunter_calls enable row level security;
revoke all on public.headhunter_docs, public.headhunter_doc_versions, public.headhunter_calls from public, anon, authenticated;
grant all on public.headhunter_docs, public.headhunter_doc_versions, public.headhunter_calls to service_role;
