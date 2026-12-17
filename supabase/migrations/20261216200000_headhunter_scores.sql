-- AI 헤드헌터: 건마다 정한 기준으로 사람을 잰 기록. 설계: docs/headhunter-harness-ko.md "기준과 평가".
--
--   기준은 searches/<건>/CRITERIA.md에 있다. `## 제목` 하나가 기준 하나이고, 제목 바로 아래 글이 척도(무엇을
--   얼마나 가졌는지), 그 아래 `###` 절들이 눈금이 되는 사람과 이 회사가 원하는 정도다.
--   점수는 "얼마나 가졌는가"이지 "이 회사에 얼마나 좋은가"가 아니다. 그래서 회사가 원하는 정도가 바뀌어도 남는다.
--   이 표는 Harper가 누구를 왜 그렇게 봤는지 기억하려고 있다. 합계나 순서로 연락할 사람을 고르지 않는다.
--   고치지 않고 쌓기만 한다. 같은 건·사람·기준의 가장 나중 줄이 지금 점수다.
create table if not exists public.headhunter_scores (
  id bigint generated always as identity primary key,
  at timestamptz not null,
  search_id text not null references public.headhunter_searches (id) on delete cascade,
  ref text not null,          -- 그 사람의 공개 페이지(ledger·사람 파일과 같은 정규화)
  name text not null,
  criterion text not null,    -- CRITERIA.md의 ## 제목
  scale text not null,        -- 잴 때의 척도 글. 척도가 바뀐 뒤 다시 재지 않은 점수를 알아본다
  score smallint,             -- 1~10. 비어 있으면 모른다는 뜻이고, 낮다는 뜻이 아니다
  reason text not null,
  basis text not null,        -- 무엇을 보고 쟀는지(명단 한 줄, 논문 본문, 대화)
  wake_id text
);
create index if not exists headhunter_scores_search_idx on public.headhunter_scores (search_id, id);

alter table public.headhunter_scores enable row level security;
revoke all on public.headhunter_scores from public, anon, authenticated;
grant all on public.headhunter_scores to service_role;
