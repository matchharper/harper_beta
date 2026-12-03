-- Checkpoint recovery (agentReplyRecovery.ts, every minute) looked for saved reply
-- checkpoints by opening every conversation's talent_agent_runtime.state. state is
-- TOASTed and mostly the previous turn's record (`previous`, about 155 MB of 163 MB
-- across 6,588 rows on 2026-12-02), and the scan decompressed it once per expression:
-- about 300 MB of buffers per call to find the 0-2 rows that hold a checkpoint.
-- The index holds only rows with a checkpoint, and the function's added condition is
-- the same expression, so the scan opens just those rows. Rows without checkpoints
-- were never returned, so what is claimed does not change.
--
-- Live database: run each statement as written, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS talent_agent_runtime_has_checkpoint_idx
  ON public.talent_agent_runtime (conversation_id)
  WHERE coalesce(state->'checkpoints', '{}'::jsonb) <> '{}'::jsonb;

create or replace function public.claim_career_agent_checkpoint_recovery(p_limit integer default 20)
returns table ("userId" uuid,"conversationId" uuid,checkpoint jsonb)
language plpgsql security invoker set search_path='' as $$
declare runtime_row record; item record; next_state jsonb; claimed integer:=0;
begin
 for runtime_row in select r.* from public.talent_agent_runtime r
  where coalesce(r.state->'checkpoints','{}'::jsonb)<>'{}'::jsonb
   and coalesce((r.state#>>'{activeReply,expiresAt}')::timestamptz,'-infinity'::timestamptz)<=now()
   and exists(select 1 from jsonb_each(coalesce(r.state->'checkpoints','{}')) c
    where coalesce(c.value->>'executionEnvironment','production')=public.career_execution_environment()
    and coalesce((c.value->>'recoveryAfter')::timestamptz,'-infinity'::timestamptz)<=now()
     and public.career_checkpoint_work_ready(r.user_id,c.value)
     and (c.value#>>'{continuation,channel}' in ('career','background') or c.value#>>'{continuation,emailReplyJobId}' is not null)
     and not (coalesce(r.state->'completedReplyIds','{}') ? c.key))
  order by r.conversation_id limit p_limit for update skip locked
 loop
  next_state:=runtime_row.state;
  for item in select c.key,c.value from jsonb_each(coalesce(next_state->'checkpoints','{}')) c
   where coalesce(c.value->>'executionEnvironment','production')=public.career_execution_environment()
    and coalesce((c.value->>'recoveryAfter')::timestamptz,'-infinity'::timestamptz)<=now()
    and public.career_checkpoint_work_ready(runtime_row.user_id,c.value)
    and not (coalesce(next_state->'completedReplyIds','{}') ? c.key)
    and (c.value#>>'{continuation,channel}' in ('career','background') or c.value#>>'{continuation,emailReplyJobId}' is not null)
   order by c.key limit p_limit-claimed
  loop
   next_state:=jsonb_set(next_state,array['checkpoints',item.key,'recoveryAfter'],to_jsonb(now()+interval '2 minutes'));
   "userId":=runtime_row.user_id; "conversationId":=runtime_row.conversation_id; checkpoint:=item.value;
   claimed:=claimed+1; return next;
  end loop;
  update public.talent_agent_runtime set state=next_state where conversation_id=runtime_row.conversation_id;
  exit when claimed>=p_limit;
 end loop;
end $$;
