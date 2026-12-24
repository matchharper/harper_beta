-- Posts the collector (data_sc/opportunities) reads outside Harper: paid work that is not a full-time posting, and
-- how whoever posted it can be reached. Read by src/lib/connections/found.ts; written only by the collector.
--
-- Same statements as data_sc opportunities/sql/opportunity_items.sql (commit 041956b, 2026-12-24), which the
-- collector's Postgres tests create and use. Nothing in this file changes a table that exists.
--
-- Only the service role reads or writes these tables: members never query them, the server does it for them
-- (found.ts), as with harper_files. Not applied anywhere yet: a file here is not a reason to apply it (AGENTS.md).
--
-- The table names are the collector's working names. Shaun said he would decide them (2026-12-23) and has not yet:
-- renaming means this file, FOUND_TABLE and FOUND_CONTACTS_TABLE in found.ts, and the collector's store.

-- 기회를 저장하는 새 표 (초안, 12/23). 아직 어디에도 적용하지 않았다.
-- 표 이름과 자리는 호진님과 맞춘 뒤 harper_beta의 supabase/migrations로 옮긴다.
-- 공고 표(company_roles)는 인덱스가 179개라 저장이 느리다(11/24 운영 기록). 이 표는 인덱스를 다섯만 둔다.
-- halfvec은 pgvector가 주는 형식이고 운영 DB에 이미 있다 (role_search가 쓴다).
begin;

create table if not exists public.opportunity_items (
  id uuid primary key,
  source text not null,                 -- 모은 곳
  source_key text not null,             -- 그곳에서 이 글을 가리키는 값
  source_url text not null,             -- 원래 글 주소
  canonical_url text,                   -- 추적용 꼬리표를 뗀 주소 (중복 거르기)
  stage text not null default 'listed',  -- listed | itemized. 값 제약은 두지 않는다: harper_beta 지침(꼭 필요한 제약만), 값은 수집 코드가 정한다
  title text not null,
  raw_text text,                        -- 원문 전체
  posted_at timestamptz,
  kind text,                            -- 1 종류
  poster_type text,                     -- 2 company | person
  poster_name text,
  summary text,                         -- 3 한 줄 요약
  deadline timestamptz,                 -- 4
  deadline_open_ended boolean,          -- 4 상시·채용 시 마감
  location_text text,                   -- 5
  work_mode text,
  country_code text,
  pay jsonb,                            -- 6 글에 적힌 보상. 추정값은 estimated=true
  requirements jsonb,                   -- 7 {must:[], nice:[]}
  contact_route text,                   -- 8
  member_view text,                     -- interest | apply_link | team_queue | search_only | hidden
  platform text,
  platform_company_known boolean,
  harper_can_apply boolean,
  time_slots jsonb not null default '[]'::jsonb,   -- 10
  hours_per_week numeric,
  duration_text text,
  status text not null default 'open',   -- 11 open | closed | removed | unverified
  status_checked_at timestamptz,
  check_failures integer not null default 0,
  author_name text,                     -- 12
  author_profile_url text,
  company_type text,                    -- 13
  language text,                        -- 14
  referral_bonus_text text,
  -- 공고 표와 회사 표를 가리키지만 외래 키는 걸지 않는다. 걸면 이 표를 만들 때 두 표가 잠기고,
  -- 두 표에서 줄을 지울 때마다 이 표를 찾아보게 된다. 사라진 공고는 수집기가 대조해서 닫는다(sync_closed).
  role_id uuid,
  company_workspace_id uuid,
  content_hash text,
  extra jsonb not null default '{}'::jsonb,
  -- 2.0 화면의 검색·채점·카드가 읽는 값. 지금 role_search와 company_roles에서 읽는 형식에 맞췄다 (12/23).
  apply_url text,                       -- 회원을 보낼 지원 주소
  pay_min numeric,                      -- 금액이 적힌 글에만. pay(jsonb)에서 옮긴 숫자
  pay_max numeric,
  pay_currency text,
  pay_period text,                      -- hour | day | week | month | year | project
  countries jsonb not null default '[]'::jsonb,   -- 할 수 있는 나라 (ISO 두 글자)
  worldwide boolean,                    -- 수집한 곳이 나라 제한이 없다고 밝혔는지. 검색: country_code = $1 or worldwide or countries ? $1
  contact_method text,                  -- email | apply_link | comment | unknown (hiringPost.contactMethod와 같은 값)
  title_embedding halfvec(1536),        -- text-embedding-3-small, 1536차원 (role_search.embedding과 같다)
  title_embedding_text text,            -- 임베딩한 제목. 제목이 바뀌면 다시 만든다
  embedding_model text,
  summary_sections jsonb,               -- 채점이 읽는 구획 요약을 넣어 둘 자리. company_roles.summary와 같은 모양 {언어: {content, sections, sourceHash}}
  keyword_tsv tsvector generated always as (
    to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(extra->>'search_text', ''))
  ) stored,
  opened_at timestamptz not null,       -- 새로 열린 기회 목록을 만들 때 쓴다
  closed_at timestamptz,                -- 닫힌 기회 목록을 만들 때 쓴다
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (source, source_key)
);
create index if not exists opportunity_items_live_idx on public.opportunity_items (status, stage, kind);
create index if not exists opportunity_items_canonical_idx on public.opportunity_items (canonical_url) where canonical_url is not null;
create index if not exists opportunity_items_changed_idx on public.opportunity_items (updated_at);
create index if not exists opportunity_items_role_idx on public.opportunity_items (role_id) where role_id is not null;
create index if not exists opportunity_items_keyword_idx on public.opportunity_items using gin (keyword_tsv);
-- 제목 임베딩에는 벡터 인덱스를 두지 않는다. 2.0 검색도 조건으로 거른 뒤 전부 비교한다 (role_search에 벡터 인덱스 없음, 12/23 확인).

-- 9 연락처 값과 출처. normalized는 "같은 연락처에 30일 안에 다시 연락하지 않는다"를 지키는 데 쓴다.
create table if not exists public.opportunity_contacts (
  opportunity_id uuid not null references public.opportunity_items(id) on delete cascade,
  kind text not null,
  value text not null,
  normalized text not null,
  origin text not null default 'in_post',   -- in_post(글에 적힘) | found(글 밖에서 찾음)
  found_via text,
  purpose text not null default 'unknown',  -- apply | recruiting | return | other | unknown
  evidence text,
  created_at timestamptz not null,
  primary key (opportunity_id, kind, normalized)
);
create index if not exists opportunity_contacts_normalized_idx on public.opportunity_contacts (normalized);

-- 같은 기회가 올라온 다른 곳. 합칠 때 모은 곳을 모두 남긴다.
create table if not exists public.opportunity_sightings (
  source text not null,
  source_key text not null,
  opportunity_id uuid not null references public.opportunity_items(id) on delete cascade,
  url text,
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  primary key (source, source_key)
);

-- 수집처별 상태: 어디까지 읽었는지(cursor), 마지막으로 성공한 때. 수집이 멈춘 곳을 여기서 본다.
create table if not exists public.opportunity_source_state (
  source text primary key,
  cursor text,
  last_run_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  last_report jsonb
);

alter table public.opportunity_items enable row level security;
alter table public.opportunity_contacts enable row level security;
alter table public.opportunity_sightings enable row level security;
alter table public.opportunity_source_state enable row level security;
revoke all on public.opportunity_items, public.opportunity_contacts, public.opportunity_sightings, public.opportunity_source_state from public, anon, authenticated;
grant all on public.opportunity_items, public.opportunity_contacts, public.opportunity_sightings, public.opportunity_source_state to service_role;

commit;
