-- /network 대화에서 Harper가 팀에게 넘긴 다음 일(견적·찾기 시작, 확인하겠다고 한 답 등).
-- 값이 있으면 팀이 답할 차례다. /ops GTM 'Part-time 테스트' 탭의 '팀 차례'와 Slack 알림이 읽는다.
-- team_next_at은 팀 차례가 된 때(상대가 그때부터 기다린다). 팀이 직접 메일을 보내거나 대화가 닫히면 둘 다 비운다.
alter table public.network_threads
  add column if not exists team_next text,
  add column if not exists team_next_at timestamptz;
