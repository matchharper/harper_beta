-- AI 헤드헌터: 건마다 정한 기준(searches/<건>/CRITERIA.md의 ## 제목)으로 사람을 잰 점수와 이유.
-- 점수는 Harper가 전에 이 사람을 어떻게 봤는지 기억하려고 남긴다. 합이나 순서로 연락할 사람을 고르지 않는다.
-- 고치지 않고 쌓기만 한다. 같은 건·사람·기준의 가장 최근 줄이 지금 점수다.
create table if not exists public.headhunter_scores (
  id bigserial primary key,
  at timestamptz not null default now(),
  search text not null,
  ref text not null,              -- 그 사람의 공개 페이지(사람 파일과 같은 정규화)
  name text not null,
  criterion text not null,        -- CRITERIA.md의 ## 제목
  criterion_text text,            -- 잴 때의 그 기준 설명. 기준이 바뀐 뒤 다시 재지 않은 점수를 알아본다
  score smallint,                 -- 1~10. 비어 있으면 "모름": 낮다는 뜻이 아니다
  reason text not null,
  evidence text,
  depth text,                     -- 무엇을 보고 쟀는지(명단 한 줄, 작업물, 대화)
  wake_id text
);
create index if not exists headhunter_scores_search_idx on public.headhunter_scores (search, criterion, ref, at desc);

alter table public.headhunter_scores enable row level security;
revoke all on public.headhunter_scores from public, anon, authenticated;
grant all on public.headhunter_scores to service_role;
grant usage, select on sequence public.headhunter_scores_id_seq to service_role;
