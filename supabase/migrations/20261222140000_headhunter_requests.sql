-- 풀타임 채용 요청(src/lib/connections)과 헤드헌터 책상(headhunter/)을 잇는다. 요청 하나에 건 하나.
-- 이 칸이 찬 건은 회사와 메일을 주고받지 않는다: 회사와는 그 요청을 맡긴 회원의 Harper가 대화하고, 회사가 한 말과
-- 요청 파일이 여기로 오고(headhunter_messages, channel 'harper'), 찾은 사람과 물을 것이 같은 길로 돌아간다.
-- 코드: src/lib/connections/hiringDesk.ts, headhunter/src/tools.ts.
--
--   request_id        요청의 id(harper_connection_facts.request_id와 같은 값).
alter table public.headhunter_searches add column if not exists request_id uuid;
create unique index if not exists headhunter_searches_request_id_key on public.headhunter_searches (request_id) where request_id is not null;
