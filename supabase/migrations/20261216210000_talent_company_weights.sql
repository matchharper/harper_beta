-- Career: 한 사람의 기회 목록에서 Harper가 낮춘 회사.
-- 설계: docs/career-good-opportunity-recommendation-ko.md 2.22.
--
--   기회 목록은 회사마다 가장 좋은 선택지 하나를 그 점수 × 회사 가중치 순서로 보여 준다.
--   최근에 추천한 회사의 가중치는 추천 기록에서 계산하므로 여기에 저장하지 않는다.
--   이 표는 Harper가 정기 실행·밤 돌아보기처럼 사람 없이 도는 실행에서 특정 회사를 낮춘 사실만 담는다.
--   Harper는 workspace의 company_weights.md로 읽고, 줄을 지우면 원래 가중치로 돌아간다(행 삭제).
create table if not exists public.talent_company_weights (
  id uuid primary key default gen_random_uuid(),
  talent_id uuid not null references public.talent_users (user_id) on delete cascade,
  company_workspace_id uuid not null references public.company_workspace (company_workspace_id) on delete cascade,
  weight numeric not null check (weight > 0 and weight < 1),
  reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (talent_id, company_workspace_id)
);

alter table public.talent_company_weights enable row level security;
revoke all on public.talent_company_weights from public, anon, authenticated;
grant all on public.talent_company_weights to service_role;
