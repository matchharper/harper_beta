-- 연락할 사람: 회사(company_workspace)마다 미리 찾아 둔 사람(대표·CTO 등)과 그 업무 이메일.
-- 회사 추천의 '연락하기'에서 Harper가 받는 사람으로 쓰고, 상세에는 이름·직함·이메일 확인 여부만 보인다.
-- 기획 정본은 Notion 'CTA' 문서(https://app.notion.com/p/42f7277d26df806e9005f6bd483bc7a3)의 '이메일 수집 전략'.
-- vendor(treg)에서 찾은 주소는 공개 출처가 아니라 company_datas(공개 자료)에 넣지 않고 여기에만 둔다.
-- 서버(service role)만 읽고 쓴다.

create table if not exists public.company_contacts (
  id uuid primary key default gen_random_uuid(),
  company_workspace_id uuid not null references public.company_workspace(company_workspace_id) on delete cascade,
  name text not null,
  title text,
  -- 이 회사에서 맡은 자리: ceo · cto 등. 사용자 직무에 맞춰 더 찾은 사람도 같은 표에 쌓는다.
  role text,
  linkedin_url text,
  email text,
  -- 메일함 확인 결과(treg X-Treg-Route-Verify): valid만 보내는 데 쓴다. 반송이 나면 invalid로 바꾼다.
  email_verdict text,
  email_checked_at timestamptz,
  -- 사람을 어디서 찾았는지(crunchbase · treg_search 등)와 주소를 준 provider
  source text,
  provider text,
  -- 근거(검색 결과의 헤드라인 등)와 그 밖의 원자료
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 같은 회사의 같은 사람은 한 줄: 다시 찾으면 그 줄을 고친다.
create unique index if not exists company_contacts_company_name_key
  on public.company_contacts (company_workspace_id, lower(name));

alter table public.company_contacts enable row level security;
