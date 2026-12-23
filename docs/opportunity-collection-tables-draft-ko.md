# 기회 수집 표 초안 (2026-12-23, 운영 DB에 적용하지 않음)

Harper 2.0에서 채용 공고 밖의 기회(외주, 파트타임, 자문, 행사 등)를 모으는 새 수집 코드가 쓰려는 표의 초안이다.
수집 코드는 `matchharper/data_sc`의 `crawler/opportunities-v2` 브랜치, `opportunities/` 폴더에 있다.

- 이 파일은 migration이 아니다. `supabase/migrations/`에 두지 않은 것은 아래 "맞물리는 방식"이 정해지지 않았기 때문이다.
- 표 이름과 열은 바뀔 수 있다. 이름은 Shaun이 정한다.
- 이 브랜치는 `career/harper-connections-1223`에서 갈라 나왔고, 이 문서 하나만 더했다.

## 왜 표가 따로 필요한가

`company_roles`는 회사의 채용 공고를 전제로 한다. 아래 항목을 담을 자리가 없다.

- 연락 방법: 글에 적힌 메일, 회사 지원 링크, 그 플랫폼 안에서만 지원, 댓글·DM, 전화만, 없음
- 회원에게 보여 주는 방식: Harper가 대신 물어봄, 지원 링크로 보냄, 팀이 확인, 검색에만, 숨김
- 한 줄 요약 (목록과 검색용)
- 회사가 아닌 글쓴이 (개인, 익명 발주자)
- 같은 기회를 어느 수집처에서 봤는지, 수집처마다 어디까지 읽었는지

## 2.0 화면과 맞물리는 방식 (정해야 함)

2.0 기회 페이지는 `company_roles`에서 만들어지는 검색용 표만 읽는다(`search_opportunities`, 종류는 인턴·파트타임·계약).
추천을 저장하는 표는 공고나 회사만 가리킬 수 있다. 그래서 아래 표에만 넣은 기회는 지금 2.0 화면에 보이지 않는다.

| 안 | 내용 | 걸리는 점 |
| --- | --- | --- |
| A | 새 수집처 기회도 `company_roles`에 넣는다 | 회사 없는 글을 담지 못한다. 제목 임베딩이 저장되는 순간 운영 검색에 나온다 |
| B | 2.0 검색이 이 표를 새 참조 종류로 읽는다 | 검색, 채점, 추천 저장, 카테고리 참조, 화면을 모두 고쳐야 한다 |
| C | 회사가 확인되는 기회는 `company_roles`에 두고, 이 표는 `role_id`로 붙는 곁표로 쓴다. 회사 없는 기회는 이 표에만 두고 출시 뒤 B로 간다 | 수집 쪽이 `company_roles` 저장 경로를 따라야 한다 |

수집 쪽의 권고는 C다. 호진님께 확인할 것:

1. 회사 없는 기회(익명 외주, 개인 글, 행사)를 2.0 페이지에 올릴 계획과 참조 방식
2. `work`에 외주(freelance)를 추가할지, 계약이나 파트타임으로 접을지. 종류가 비면 정규직 검색에 섞인다
3. 출시 전에 새 행을 숨기는 방법 (임베딩을 늦게 저장, 전용 `source_provider`, `testOnly`)
4. 일반 공고에도 "Harper가 글쓴이에게 대신 묻기"를 붙일지, 곁표의 `contact_route`를 어느 코드가 읽을지

## 표 초안

```sql
-- 기회를 저장하는 새 표 (초안, 12/23). 아직 어디에도 적용하지 않았다.
-- 표 이름과 자리는 호진님과 맞춘 뒤 harper_beta의 supabase/migrations로 옮긴다.
-- 공고 표(company_roles)는 인덱스가 179개라 저장이 느리다(11/24 운영 기록). 이 표는 인덱스를 넷만 둔다.
begin;

create table if not exists public.opportunity_items (
  id uuid primary key,
  source text not null,                 -- 모은 곳
  source_key text not null,             -- 그곳에서 이 글을 가리키는 값
  source_url text not null,             -- 원래 글 주소
  canonical_url text,                   -- 추적용 꼬리표를 뗀 주소 (중복 거르기)
  stage text not null default 'listed' check (stage in ('listed', 'itemized')),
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
  status text not null default 'open' check (status in ('open', 'closed', 'removed', 'unverified')),  -- 11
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
```
