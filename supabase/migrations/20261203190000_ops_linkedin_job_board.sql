-- /ops/gtm-plays 링크드인 공고 현황(탭 6)이 보여 주는 것. Recruiter 화면을 읽는 동기화(docs/scheduled/linkedin-jobs-board-sync-ko.md)가 쓰고,
-- 화면은 읽기만 한다. key마다 JSON 하나: `project:<Recruiter 프로젝트 id>`(날짜별 조회·지원 클릭한 횟수, 공고 기록과 내용),
-- `meta`(마지막 업데이트, 칸 수), `harper`(그 시각까지의 Harper 숫자), `advice`(TL;DR). 모양은 src/lib/gtmPlays/linkedinBoard/types.ts.
-- 칼럼을 늘리지 않고 JSON 필드를 더한다. 서버(service role)만 읽고 쓴다.
create table if not exists public.ops_linkedin_job_board (
  key text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.ops_linkedin_job_board enable row level security;
revoke all on public.ops_linkedin_job_board from public, anon, authenticated;
grant all on public.ops_linkedin_job_board to service_role;
