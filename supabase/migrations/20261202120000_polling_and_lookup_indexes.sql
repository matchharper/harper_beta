-- Lookups and recovery scans that read far more than they return.
-- Measured on the live database (pg_stat_statements, 2026-11-30 09:09 to 2026-12-02 08:23 UTC):
-- each query below touched tens of MB to over 1 GB of shared_buffers per call to
-- return a few rows or none, pushing out pages other queries need (role_search included).
-- Recovery scans get an index holding only the rows still waiting, written with
-- the same expressions as the query so the planner can prove it applies.
--
-- Live database: run each statement as written, outside a transaction.

-- 1. documents by URL (tools/documentCache.ts fetchCachedDocument and its
-- source_scope='unknown' lookup, api/tool/scrape). No index on url, so each call
-- walked documents_created_at_idx backward over ~540,000 rows: about 1 GB of
-- buffers and 0.9 s, about 2 calls a minute. Hash, not btree: a btree entry
-- over ~2.7 kB fails the insert, and stored URLs reach 1,943 bytes already.
CREATE INDEX CONCURRENTLY IF NOT EXISTS documents_url_hash_idx
  ON public.documents USING hash (url);

-- 2. One person's messages, newest first (workspace/adapters/conversation.ts
-- search: user_id = $1 AND content ILIKE ...; also user_id + message_type reads).
-- Every existing user_id index is partial (user chat, profile submit, form rows),
-- so the search scanned all of talent_messages: about 930 MB and 3.8 s per call.
CREATE INDEX CONCURRENTLY IF NOT EXISTS talent_messages_user_created_all_idx
  ON public.talent_messages (user_id, created_at DESC);

-- 3. One person's activity events (Career reads by talent_id, often with
-- conversation_id/event_type, newest first). Only the primary key and a GIN on
-- changed_domains existed, so about 180,000 calls in two days each scanned the
-- whole 47 MB table.
CREATE INDEX CONCURRENTLY IF NOT EXISTS talent_activity_events_talent_created_idx
  ON public.talent_activity_events (talent_id, created_at DESC);

-- 4. Landing visits by local_id (admin career funnel: local_id = ANY(...)).
-- No index on local_id: about 20,000 calls, each scanning the 59 MB table.
CREATE INDEX CONCURRENTLY IF NOT EXISTS landing_logs_local_id_idx
  ON public.landing_logs (local_id);

-- 5. Career email delivery recovery (web background/delivery.ts
-- recoverCareerEmailDeliveries, every minute). career_agent_email_per_run
-- returned every career_agent_v1 delivery ever made (11,637), and each one's
-- TOASTed payload was decompressed to read auditCompletedAt: about 410 MB and
-- 1.8 s per call to find none.
CREATE INDEX CONCURRENTLY IF NOT EXISTS talent_opportunity_delivery_career_recovery_idx
  ON public.talent_opportunity_delivery (updated_at)
  WHERE payload->>'runContract' = 'career_agent_v1'
    AND payload->>'auditCompletedAt' IS NULL
    AND status IN ('queued', 'retry', 'sending', 'sent');

-- 6. Internal evaluation recovery (web matching/internalScoring/backend.ts
-- recoverInternalEvaluations, every minute). career_internal_evaluation_recovery_idx
-- kept every internal evaluation run (1,489), and the scan decompressed each
-- run's coverage (about 100 kB) to find completionNotifiedAt: about 220 MB and
-- 0.8 s per call to find none. Each OR branch of the query implies one branch
-- here. The executor is left to the query's filter so a parameter cannot stop the
-- planner from using the index; this index replaces the old one.
CREATE INDEX CONCURRENTLY IF NOT EXISTS opportunity_discovery_run_internal_eval_recovery_idx
  ON public.opportunity_discovery_run (created_at)
  WHERE trigger = 'career_internal_evaluation'
    AND (status = 'handed_off'
      OR NOT coverage ? 'completionNotifiedAt'
      OR status IN ('failed', 'partial'));
DROP INDEX CONCURRENTLY IF EXISTS public.career_internal_evaluation_recovery_idx;

-- 7. Active run count (Worker opp/worker.py: status IN queued/running/handed_off
-- joined to talent_users). With no status index the plan probed every person's
-- run history: about 1.4 GB of buffers per call, about 4,700 calls in two days.
CREATE INDEX CONCURRENTLY IF NOT EXISTS opportunity_discovery_run_active_talent_idx
  ON public.opportunity_discovery_run (talent_id)
  WHERE status IN ('queued', 'running', 'handed_off');

-- 8. On-demand email retry claim (Worker utils/on_demand_delivery_retry.py
-- claim_due_on_demand_email_retry, about 32 calls a minute). The live plan starts
-- from email deliveries in failed/queued and, with no index for them, scanned all
-- ~180,000 deliveries (about 70 MB) to find 8. With an index on only one side the
-- planner scans the other table whole instead, so both sides get one.
CREATE INDEX CONCURRENTLY IF NOT EXISTS talent_opportunity_delivery_email_retry_idx
  ON public.talent_opportunity_delivery (discovery_run_id)
  WHERE channel = 'email' AND status IN ('failed', 'queued');
CREATE INDEX CONCURRENTLY IF NOT EXISTS opportunity_discovery_run_delivery_retry_pending_idx
  ON public.opportunity_discovery_run (id)
  WHERE status = 'partial'
    AND coalesce(coverage->>'deliveryRetryPending', 'false') = 'true';

-- 9. Company search result notice claim (Worker company_first_search/repository.py
-- claim_due_result_notice_run_id, about 34 calls a minute). It read the result of
-- every finished run (about 2,000) to find unsent notices: about 95 MB per call.
CREATE INDEX CONCURRENTLY IF NOT EXISTS company_first_search_runs_notice_due_idx
  ON public.company_first_search_runs (finished_at, id)
  WHERE status IN ('succeeded', 'skipped', 'failed')
    AND (trigger_reason = 'company_requested'
      OR jsonb_array_length(coalesce(result->'candidateOutreachNoticeRoleIds', '[]'::jsonb)) > 0)
    AND (coalesce(result #>> '{companyNotice,status}', '') = ''
      OR result #>> '{companyNotice,status}' IN ('failed', 'sending'));
