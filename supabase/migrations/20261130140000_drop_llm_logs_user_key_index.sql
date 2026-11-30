-- 20261121120000_ops_update_metrics_read_paths가 업데이트 지표의 가입자별 LLM 비용·시간을 위해 만든 인덱스를 지운다.
-- 2026-11-30에 /ops가 llm_logs를 읽지 않게 바꾸면서(src/lib/ops/updateMetrics.sql.ts의 UPDATE_METRICS_LLM_USAGE_SQL 삭제)
-- 이 식을 쓰는 쿼리가 없어졌다. 남은 llm_logs 사용처는 쓰기뿐인데, 이 인덱스는 쓸 때마다 갱신돼 공유 메모리를 차지한다.
-- 운영 기준 73MB, 11/21 이후 3,841번 읽혔고 모두 배포된 업데이트 지표에서 읽었다(2026-11-30 pg_stat_user_indexes).
--
-- 운영 적용: 위 웹 변경이 배포된 뒤에 지운다. 그 전에 지우면 배포된 업데이트 지표가 llm_logs를 통째로 읽는다.
-- 트랜잭션 밖에서 DROP INDEX CONCURRENTLY로 먼저 지우고 이 migration을 기록한다.
-- 되살리기: 20261121120000의 CREATE INDEX 문을 CONCURRENTLY로 실행한다.
SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS public.llm_logs_user_key_created_idx;
