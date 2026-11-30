-- The model reads conversation evidence. Execution receipts and UI event
-- streams stay in the source table for replay, rendering and diagnostics.
create view public.career_model_messages with (security_invoker=true) as
 select m.id,m.conversation_id,m.user_id,m.role,m.content,m.message_type,m.created_at,m.thinking_logs,m.is_mobile,
   case when jsonb_typeof(m.payload)='object'
     then m.payload-array['agentTurn','careerCapabilityTurn','workEvents','workFinalEvent']
     else m.payload end as payload
 from public.talent_messages m;
revoke all on public.career_model_messages from public,anon,authenticated;
grant select on public.career_model_messages to service_role;

create or replace function public.read_career_chat_inputs(
 p_user_id uuid,p_conversation_id uuid,p_cached jsonb default '{}',
 p_before bigint default null,p_history boolean default true
) returns jsonb language plpgsql stable set search_path='' as $$
declare c public.talent_conversations; s_revision text; g_revision text;
 result jsonb; summary jsonb; summary_id text; reset_history boolean; rows jsonb; after_id bigint;
begin
 select * into c from public.talent_conversations where id=p_conversation_id and user_id=p_user_id;
 if not found then raise exception 'Conversation unavailable'; end if;
 select career_read_revision::text into s_revision from public.talent_setting where user_id=p_user_id;
 select career_read_revision::text into g_revision from public.talent_integrations where talent_id=p_user_id and provider='gmail';
 s_revision:=coalesce(s_revision,'absent'); g_revision:=coalesce(g_revision,'absent');
 result:=jsonb_build_object('conversation',to_jsonb(c),'settingRevision',s_revision,'gmailRevision',g_revision);
 if p_cached->>'settingRevision' is distinct from s_revision then
   result:=result||jsonb_build_object('setting',(select to_jsonb(s)-'career_read_revision' from public.talent_setting s where user_id=p_user_id));
 end if;
 if p_cached->>'gmailRevision' is distinct from g_revision then
   result:=result||jsonb_build_object('gmail',(select to_jsonb(g)-'career_read_revision' from public.talent_integrations g where talent_id=p_user_id and provider='gmail' and status='active'));
 end if;
 if not p_history then return result; end if;
 -- A different inbox boundary can require an earlier summary. Its identity is
 -- part of the cache key even when no source row has changed.
 select jsonb_build_object('id',s.id,'to_message_id',s.to_message_id) into summary from public.talent_conversation_summaries s
 where talent_id=p_user_id and conversation_id=p_conversation_id and btrim(segment_summary)<>''
   and (p_before is null or to_message_id<p_before)
 order by to_message_id desc,created_at desc limit 1;
 summary_id:=coalesce(summary->>'id','absent');
 reset_history:=p_cached->>'historyRevision' is distinct from c.career_history_revision::text
   or p_cached->>'summaryId' is distinct from summary_id;
 if reset_history and summary_id<>'absent' then
   select to_jsonb(s) into summary from public.talent_conversation_summaries s where id=(summary_id)::uuid;
 end if;
 after_id:=case when reset_history then coalesce((summary->>'to_message_id')::bigint,0)
   else coalesce((p_cached->>'cursor')::bigint,0) end;
 select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]') into rows from public.career_model_messages m
 where user_id=p_user_id and conversation_id=p_conversation_id and id>after_id;
 return result||jsonb_build_object('historyRevision',c.career_history_revision,'summaryId',summary_id,
   'resetHistory',reset_history,'summary',case when reset_history then summary else null end,'messages',rows);
end $$;

create or replace function public.read_career_inbox(p_user_id uuid,p_conversation_id uuid,p_invocation_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare i public.talent_external_operations; messages jsonb;
begin
 select * into i from public.talent_external_operations where id=p_invocation_id and user_id=p_user_id
   and conversation_id=p_conversation_id and kind='career_invocation' and parent_id is null;
 if not found or not i.request ? 'input_message_ids' then raise exception 'Conversation inbox unavailable'; end if;
 select coalesce(jsonb_agg(to_jsonb(m) order by m.id),'[]') into messages
 from public.career_model_messages m where m.user_id=p_user_id and m.conversation_id=p_conversation_id and m.role='user'
   and i.request->'input_message_ids' @> jsonb_build_array(m.id)
   and not coalesce(i.provider_refs->'input_message_ids','[]') @> jsonb_build_array(m.id);
 return jsonb_build_object('messages',messages,'deliveredIds',coalesce(i.provider_refs->'input_message_ids','[]'),
   'inputIds',i.request->'input_message_ids','completed',i.status='completed',
   'historyBeforeMessageId',coalesce((select min(value::text::bigint) from jsonb_array_elements(i.request->'input_message_ids')),
     (select coalesce(max(id),0)+1 from public.talent_messages where user_id=p_user_id and conversation_id=p_conversation_id)),
   'deliveredEventIds',coalesce(i.provider_refs->'event_ids','[]'),
   'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at,e.id) from public.talent_external_operations e
     where e.user_id=p_user_id and e.conversation_id=p_conversation_id and e.kind='career_event'
       and coalesce(i.request->'event_ids','[]') @> jsonb_build_array(e.id)
       and not coalesce(i.provider_refs->'event_ids','[]') @> jsonb_build_array(e.id)),'[]'));
end $$;

create or replace function public.claim_career_agent_turn(p_user_id uuid,p_conversation_id uuid,p_reply_id text,p_claim_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare runtime_state jsonb; delivered jsonb; sequence bigint;
begin
 perform 1 from public.talent_conversations where id=p_conversation_id and user_id=p_user_id;
 if not found then raise exception 'Conversation unavailable'; end if;
 insert into public.talent_agent_runtime(conversation_id,user_id) values(p_conversation_id,p_user_id) on conflict(conversation_id) do nothing;
 select r.state into runtime_state from public.talent_agent_runtime r where conversation_id=p_conversation_id and user_id=p_user_id for update;
 runtime_state:=coalesce(runtime_state,'{}');
 if coalesce(runtime_state->'completedReplyIds','{}') ? p_reply_id then return jsonb_build_object('accepted',false,'completed',true,'state',runtime_state); end if;
 -- Assistant persistence may have succeeded just before the request died.
 -- Recover its already-recorded completion instead of repeating external work.
 select coalesce(payload->'agentTurn','{}'::jsonb) into delivered from public.talent_messages
 where user_id=p_user_id and conversation_id=p_conversation_id and role='assistant'
 and (payload#>>'{agentTurn,replyId}'=p_reply_id
   or (message_type='chat' and payload->>'careerTextReplyId'=p_reply_id))
 order by id desc limit 1;
 if found then
   sequence:=coalesce((runtime_state->>'completedSequence')::bigint,0)+1;
   runtime_state:=(runtime_state-'checkpoint')||jsonb_build_object('checkpoints',coalesce(runtime_state->'checkpoints','{}')-p_reply_id)||jsonb_build_object('activeReply',case when runtime_state#>>'{activeReply,replyId}'=p_reply_id then null else runtime_state->'activeReply' end,'completedSequence',sequence,
     'handbooks',case when delivered ? 'record' then public.consume_career_agent_handbooks(runtime_state->'handbooks',delivered->'record',delivered->'handbooks') else runtime_state->'handbooks' end,
     'previous',coalesce(delivered->'record',runtime_state->'previous'),
     'completedReplyIds',coalesce(runtime_state->'completedReplyIds','{}')||jsonb_build_object(p_reply_id,sequence));
   update public.talent_agent_runtime r set state=runtime_state where r.conversation_id=p_conversation_id;
   return jsonb_build_object('accepted',false,'completed',true,'state',runtime_state);
 end if;
 if runtime_state->'activeReply' is not null and runtime_state->'activeReply'<>'null'::jsonb and (runtime_state#>>'{activeReply,expiresAt}')::timestamptz>now() and runtime_state#>>'{activeReply,claimId}' is distinct from p_claim_id then
   return jsonb_build_object('accepted',false,'completed',false,'state',runtime_state);
 end if;
 -- Multiple queued replies retain their own exact transcript. The alias in
 -- the returned state selects only this reply and is never authoritative.
 runtime_state:=runtime_state||jsonb_build_object('version',1,'completedSequence',coalesce((runtime_state->>'completedSequence')::bigint,0),'activeReply',jsonb_build_object('replyId',p_reply_id,'claimId',p_claim_id,'expiresAt',now()+interval '8 minutes'));
 update public.talent_agent_runtime r set state=runtime_state where r.conversation_id=p_conversation_id;
 return jsonb_build_object('accepted',true,'state',runtime_state||jsonb_build_object('checkpoint',runtime_state#>array['checkpoints',p_reply_id]));
end $$;

create or replace function public.record_career_invocation_failure(
  p_user_id uuid,
  p_conversation_id uuid,
  p_invocation_id uuid,
  p_error text,
  p_attempt_started_at timestamptz
)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare
  item public.talent_external_operations;
  runtime jsonb;
  reply_id text := 'invocation:' || p_invocation_id;
  progress text;
  previous jsonb;
  failures integer;
  -- Waits after the 1st..4th failure; the 5th consecutive failure ends it.
  waits integer[] := array[15, 60, 240, 900];
  next_at timestamptz;
  recorded_at timestamptz;
  next_id uuid;
  error_text text := left(coalesce(nullif(btrim(p_error), ''), 'Execution failed'), 2000);
begin
  perform 1 from public.talent_conversations where id = p_conversation_id and user_id = p_user_id for update;
  if not found then return jsonb_build_object('state', 'gone'); end if;
  select * into item from public.talent_external_operations
    where id = p_invocation_id and user_id = p_user_id and conversation_id = p_conversation_id
      and kind = 'career_invocation' and status <> 'completed'
      and coalesce(request->>'execution_environment','production')=public.career_execution_environment()
    for update;
  if not found then return jsonb_build_object('state', 'gone'); end if;

  if item.parent_id is null then
    select state into runtime from public.talent_agent_runtime
      where conversation_id = p_conversation_id and user_id = p_user_id for update;
  else
    select state into runtime from public.talent_agent_work_runtime
      where work_id = item.parent_id and user_id = p_user_id for update;
  end if;
  -- Recover a durable output even if its request failed after the write. Use
  -- the same receipt recovery as a queue claim, then hand off any undelivered input.
  if not (coalesce(runtime->'completedReplyIds','{}') ? reply_id) then
    if item.parent_id is null and exists (
      select 1 from public.talent_messages m where m.user_id=p_user_id and m.conversation_id=p_conversation_id
        and m.role='assistant' and (m.payload#>>'{agentTurn,replyId}'=reply_id
          or (m.message_type='chat' and m.payload->>'careerTextReplyId'=reply_id))
    ) then
      runtime := public.claim_career_agent_turn(p_user_id,p_conversation_id,reply_id,gen_random_uuid()::text)->'state';
    elsif item.parent_id is not null and item.result#>>'{output,agentTurn,replyId}'=reply_id then
      runtime := public.career_work_runtime(p_user_id,p_conversation_id,item.parent_id,reply_id,gen_random_uuid()::text,'claim')->'state';
    end if;
  end if;
  if coalesce(runtime->'completedReplyIds','{}') ? reply_id then
    next_id := public.finish_career_invocation(p_user_id,p_conversation_id,p_invocation_id,false,null);
    return jsonb_build_object('state','recovered','nextInvocationId',next_id);
  end if;

  recorded_at := clock_timestamp();
  -- A delivery admitted during an older attempt keeps that attempt's time,
  -- even when its error arrives after the current backoff expires.
  previous := item.provider_refs -> 'failures';
  next_at := (previous->>'nextAttemptAt')::timestamptz;
  if next_at > least(recorded_at,coalesce(p_attempt_started_at,statement_timestamp())) then
    return jsonb_build_object('state','deferred','retryAfterSeconds',
      greatest(1,ceil(extract(epoch from next_at-recorded_at))::integer));
  end if;
  -- Only the existing holder can make progress while this claim is valid.
  if runtime#>>'{activeReply,replyId}'=reply_id
     and (runtime#>>'{activeReply,expiresAt}')::timestamptz>recorded_at then
    return jsonb_build_object('state','deferred','retryAfterSeconds',waits[1]);
  end if;
  progress := md5(coalesce(runtime #> array['checkpoints', reply_id], 'null'::jsonb)::text);
  failures := case
    when previous is not null and previous ->> 'progress' = progress
      then coalesce((previous ->> 'count')::integer, 0) + 1
    else 1
  end;

  if failures <= array_length(waits, 1) then
    next_at := recorded_at + make_interval(secs => waits[failures]);
    update public.talent_external_operations
      set provider_refs = provider_refs
        || jsonb_build_object(
          'failures', jsonb_build_object(
            'count', failures, 'progress', progress, 'lastError', error_text,
            'lastFailedAt', recorded_at, 'nextAttemptAt', next_at),
          'dispatch_after', next_at),
        updated_at = recorded_at
      where id = item.id;
    return jsonb_build_object('state', 'retry', 'count', failures,
      'retryAfterSeconds', waits[failures]);
  end if;

  -- Give up: the invocation is finished as failed and its inputs are marked,
  -- so the conversation shows the failure and accepts the next input.
  update public.talent_external_operations
    set status = 'completed',
      provider_refs = provider_refs || jsonb_build_object('failures', jsonb_build_object(
        'count', failures, 'progress', progress, 'lastError', error_text, 'lastFailedAt', recorded_at)),
      result = result || jsonb_build_object('failed', true, 'lastError', error_text),
      updated_at = recorded_at
    where id = item.id;
  update public.talent_messages
    set payload = coalesce(payload, '{}') || '{"careerTurnFailed":true}'
    where user_id = p_user_id and conversation_id = p_conversation_id and role = 'user'
      and coalesce(item.request -> 'input_message_ids', '[]') @> jsonb_build_array(id);
  if item.parent_id is null then
    -- What the reply had done before it gave up stays with its request (2026-11-26).
    perform public.keep_career_unfinished_work(p_user_id, p_conversation_id, reply_id,
      runtime -> 'checkpoints' -> reply_id, 'failed', coalesce(item.request -> 'input_message_ids', '[]'));
    update public.talent_agent_runtime
      set state = state
        || jsonb_build_object('checkpoints', coalesce(state -> 'checkpoints', '{}') - reply_id)
        || case when state #>> '{activeReply,replyId}' = reply_id
             then jsonb_build_object('activeReply', null) else '{}'::jsonb end
      where conversation_id = p_conversation_id and user_id = p_user_id;
  else
    update public.talent_agent_work_runtime
      set state = state
        || jsonb_build_object('checkpoints', coalesce(state -> 'checkpoints', '{}') - reply_id)
        || case when state #>> '{activeReply,replyId}' = reply_id
             then jsonb_build_object('activeReply', null) else '{}'::jsonb end
      where work_id = item.parent_id and user_id = p_user_id;
  end if;
  return jsonb_build_object('state', 'failed', 'count', failures);
end;
$function$;

-- Web instances on the previous revision still use the four-argument RPC.
create or replace function public.record_career_invocation_failure(
  p_user_id uuid,p_conversation_id uuid,p_invocation_id uuid,p_error text
) returns jsonb language sql set search_path='' as $$
  select public.record_career_invocation_failure(p_user_id,p_conversation_id,p_invocation_id,p_error,statement_timestamp());
$$;
revoke all on function public.record_career_invocation_failure(uuid,uuid,uuid,text),
  public.record_career_invocation_failure(uuid,uuid,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.record_career_invocation_failure(uuid,uuid,uuid,text),
  public.record_career_invocation_failure(uuid,uuid,uuid,text,timestamptz) to service_role;
