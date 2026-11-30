-- /ops 지표 차트의 메모(annotation). 배포·런칭·실험·지표 해석을 날짜로 남겨, 지표가 움직인 자리에서 이유가 보이게 한다.
-- 사람이 쓴 메모는 source = 'manual'. 배포·로그 변화 등에서 자동으로 생긴 메모는 status = 'needs_review'로 들어와
-- 사람이 이유를 적거나 확정하면 confirmed가 된다. (source, source_ref)는 같은 자동 메모가 두 번 생기지 않게 한다.
-- scope: 'all' 또는 차트 하나의 키(src/lib/ops/talentHealth.ts TALENT_HEALTH_CHARTS). dashboard: 어느 지표 화면의 메모인지.
-- 서버(service role)만 읽고 쓴다. 화면은 /api/internal/ops/metrics/annotations가 내부 계정만 통과시킨다. 삭제는 deleted_at만 채운다.
create table if not exists public.ops_metric_annotations (
  id uuid primary key default gen_random_uuid(),
  occurred_on date not null,
  kind text not null,
  title text not null,
  scope text not null default 'all',
  note text,
  link text,
  dashboard text not null default 'talent',
  source text not null default 'manual',
  source_ref text,
  status text not null default 'confirmed',
  created_by uuid references auth.users(id) on delete set null,
  created_by_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create unique index if not exists ops_metric_annotations_source_ref_uidx
  on public.ops_metric_annotations (source, source_ref)
  where source_ref is not null;

create index if not exists ops_metric_annotations_dashboard_occurred_idx
  on public.ops_metric_annotations (dashboard, occurred_on)
  where deleted_at is null;

alter table public.ops_metric_annotations enable row level security;
revoke all on public.ops_metric_annotations from public, anon, authenticated;
grant all on public.ops_metric_annotations to service_role;

-- 처음 넣을 메모: 10~11월 배포를 Harper List 배포일, Daily, DB 로그에서 뽑은 것(개선안 11/24, Chris).
-- 로그에서 추정한 날짜는 담당자가 확인하도록 needs_review로 넣는다.
insert into public.ops_metric_annotations (occurred_on, kind, title, note, source, source_ref, status)
values
  ('2026-11-24', 'improvement', '리텐션 배포 묶음: 다음 행동으로 끝내기, 작업 끝나면 메일, 메일 버튼, CRM, 가입 후 능동 안내', null, 'harper_list', 'seed:2026-11-24:retention-bundle', 'confirmed'),
  ('2026-11-23', 'improvement', '대신 지원 개선, Gmail 대기 제안 노출 시작', null, 'harper_list', 'seed:2026-11-23:apply-gmail-wait', 'confirmed'),
  ('2026-11-20', 'experiment', 'Gmail 연동 50:50 A/B', 'Daily 11/20', 'manual', 'seed:2026-11-20:gmail-ab', 'confirmed'),
  ('2026-11-19', 'improvement', '짧은 온보딩 (기회로 바로)', '로그 첫 기록', 'log_detect', 'seed:2026-11-19:short-onboarding', 'needs_review'),
  ('2026-11-12', 'launch', '큰 배포: 대화 UI, 정기 탐색과 일일 기회, 커리어 코칭, Exa 웹 검색, LinkedIn 앱 로그인 안내', null, 'harper_list', 'seed:2026-11-12:big-release', 'confirmed'),
  ('2026-11-09', 'improvement', '온보딩 5단계', '로그 첫 기록', 'log_detect', 'seed:2026-11-09:onboarding-5-steps', 'needs_review'),
  ('2026-11-06', 'improvement', '온보딩 메일 멈춤, 모바일 기회 목록 화면 바뀜', '로그 마지막 기록', 'log_detect', 'seed:2026-11-06:onboarding-mail-stop', 'needs_review'),
  ('2026-11-04', 'improvement', '추천 메일, 채팅 추천 알림, 첫 검색 시작 메일 멈춤', '로그 마지막 기록 (14:13)', 'log_detect', 'seed:2026-11-04:recommendation-mail-stop', 'needs_review'),
  ('2026-11-04', 'launch', '새 커리어 에이전트 (맡기기, 브라우저 대신 지원, career_agent 메일)', '로그 첫 기록 (10:48)', 'log_detect', 'seed:2026-11-04:career-agent', 'needs_review'),
  ('2026-10-29', 'improvement', '추천 피드백 버튼', '로그 첫 기록', 'log_detect', 'seed:2026-10-29:feedback-buttons', 'needs_review'),
  ('2026-10-27', 'improvement', '메일 답장 받는 방식 변경, PDF 내보내기', '로그', 'log_detect', 'seed:2026-10-27:mail-reply-pdf', 'needs_review'),
  ('2026-10-20', 'launch', '문서 (이력서 열기, 다운로드)', '로그 첫 기록', 'log_detect', 'seed:2026-10-20:documents', 'needs_review'),
  ('2026-10-15', 'improvement', '외부 지원 버튼 (Harper와 지원, 직접 지원)', '로그 첫 기록', 'log_detect', 'seed:2026-10-15:apply-buttons', 'needs_review'),
  ('2026-10-09', 'experiment', '온보딩 단계 순서 실험 (10/18까지)', '로그', 'log_detect', 'seed:2026-10-09:onboarding-order', 'needs_review'),
  ('2026-10-09', 'launch', '대신 지원 첫 버전 (지원 시작 제안)', '로그 첫 기록', 'log_detect', 'seed:2026-10-09:apply-v1', 'needs_review')
on conflict (source, source_ref) where source_ref is not null do nothing;
