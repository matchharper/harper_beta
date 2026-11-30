-- A reply that ends before it finishes (the person pressed Stop, or it failed repeatedly) used to lose
-- everything it had done: its checkpoint was cleared, and the next reply saw only "[Stop]". In the
-- 2026-11-26 persona comparison three stopped replies were sent again and searched the web 14 more
-- times for what they had already found. OpenClaw keeps a failed run's completed tool calls for the
-- next run the same way (docs.openclaw.ai/reference/transcript-hygiene).
--
-- The completed tool results of the checkpoint are kept on the request the reply answered, as
-- talent_messages.payload.careerUnfinishedWork. The model history shows a short list of them with
-- that request, and the day's conversation record (records/conversation/) holds them in full.
-- Nothing else changes: leases, checkpoints and cleanup are released exactly as before.

create or replace function public.keep_career_unfinished_work(
  p_user_id uuid,
  p_conversation_id uuid,
  p_reply_id text,
  p_checkpoint jsonb,
  p_reason text,
  p_message_ids jsonb
)
returns void
language plpgsql
set search_path to ''
as $function$
declare
  work jsonb := p_checkpoint #> '{record,toolResults}';
  target bigint;
begin
  if work is null or jsonb_typeof(work) <> 'array' or jsonb_array_length(work) = 0 then return; end if;
  -- The request this reply answered: its own message, its continuation's source, the newest input of
  -- its invocation, or else the newest of the messages the caller is closing.
  target := coalesce(
    substring(p_reply_id from '^message:([0-9]+)$')::bigint,
    (p_checkpoint #>> '{continuation,sourceMessageId}')::bigint,
    (select max((value #>> '{}')::bigint) from public.talent_external_operations i,
       jsonb_array_elements(coalesce(i.provider_refs -> 'input_message_ids', i.request -> 'input_message_ids', '[]'))
       where 'invocation:' || i.id = p_reply_id and i.user_id = p_user_id and i.conversation_id = p_conversation_id),
    (select max((value #>> '{}')::bigint) from jsonb_array_elements(coalesce(p_message_ids, '[]'))));
  if target is null then return; end if;
  update public.talent_messages
    set payload = coalesce(payload, '{}') || jsonb_build_object('careerUnfinishedWork',
      coalesce(payload -> 'careerUnfinishedWork', '[]') || jsonb_build_array(jsonb_build_object(
        'replyId', p_reply_id, 'reason', p_reason, 'endedAt', now(), 'toolResults', work)))
    where id = target and user_id = p_user_id and conversation_id = p_conversation_id and role = 'user';
exception when others then
  -- Keeping the work is a courtesy to the next reply; Stop and the failure record must never fail on it.
  raise warning 'keep_career_unfinished_work skipped for %: %', p_reply_id, sqlerrm;
end;
$function$;

revoke all on function public.keep_career_unfinished_work(uuid, uuid, text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.keep_career_unfinished_work(uuid, uuid, text, jsonb, text, jsonb) to service_role;

create or replace function public.stop_career_conversation(p_user_id uuid,p_conversation_id uuid,p_client_request_ids jsonb default '[]',p_source_message_id bigint default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare sources jsonb; replies jsonb; receipt public.talent_messages; item record; cleanup uuid; stopped jsonb;
begin
 perform 1 from public.talent_conversations where id=p_conversation_id and user_id=p_user_id for update;
 if not found then raise exception 'Conversation unavailable'; end if;
 if p_source_message_id is not null and not exists(select 1 from public.talent_messages where id=p_source_message_id
   and user_id=p_user_id and conversation_id=p_conversation_id and role='user') then raise exception 'Chat turn unavailable'; end if;
 select coalesce(jsonb_agg(distinct id),'[]') into sources from (
   select (i.request->>'source_message_id')::bigint id from public.talent_external_operations i
     where i.user_id=p_user_id and i.conversation_id=p_conversation_id and i.kind in ('career_invocation','career_dependency','career_event') and i.status not in ('completed','cancelled')
   union select coalesce((r.request->>'source_message_id')::bigint,(i.request->>'source_message_id')::bigint)
     from public.talent_external_operations i left join public.talent_external_operations r
       on r.id=(i.provider_refs->>'current_execution_id')::uuid and r.parent_id=i.id
       and r.user_id=i.user_id and r.conversation_id=i.conversation_id and r.kind='browser_run'
     where i.user_id=p_user_id and i.conversation_id=p_conversation_id and i.kind='browser_session' and i.status='human'
   union select value::text::bigint from public.talent_external_operations i,
     jsonb_array_elements(coalesce(i.request->'input_message_ids',i.request->'source_refs','[]'))
     where i.user_id=p_user_id and i.conversation_id=p_conversation_id and i.kind in ('career_invocation','delegated_work') and i.status not in ('completed','cancelled')
   union select m.id from public.talent_messages m where m.user_id=p_user_id and m.conversation_id=p_conversation_id
     and m.role='user' and m.message_type<>'career_turn_stop' and p_client_request_ids ? (m.payload->>'clientRequestId')
   union select (c.value#>>'{continuation,sourceMessageId}')::bigint from public.talent_agent_runtime r,jsonb_each(coalesce(r.state->'checkpoints','{}')) c
     where r.user_id=p_user_id and r.conversation_id=p_conversation_id
   union select substring(r.state#>>'{activeReply,replyId}' from '^message:([0-9]+)$')::bigint from public.talent_agent_runtime r
     where r.user_id=p_user_id and r.conversation_id=p_conversation_id
   union select p_source_message_id
 ) s where id is not null;
 select coalesce(jsonb_agg(distinct reply),'[]') into replies from (
   select 'invocation:'||id reply from public.talent_external_operations where user_id=p_user_id and conversation_id=p_conversation_id and kind='career_invocation' and status<>'completed'
   union select 'message:'||value::text from jsonb_array_elements(sources)
   union select c.key from public.talent_agent_runtime r,jsonb_each(coalesce(r.state->'checkpoints','{}')) c where r.user_id=p_user_id and r.conversation_id=p_conversation_id
   union select r.state#>>'{activeReply,replyId}' from public.talent_agent_runtime r where r.user_id=p_user_id and r.conversation_id=p_conversation_id
 ) r where reply is not null;
 -- Close scheduler ownership before releasing the runtime claim. Match the
 -- discovery-run -> runtime lock order of background completion/cancellation.
 update public.opportunity_discovery_run
   set status='cancelled',completed_at=coalesce(completed_at,now()),updated_at=now(),
     error_message='User stopped the conversation work'
   where talent_id=p_user_id and conversation_id=p_conversation_id
     and status='handed_off' and trigger_payload->>'runContract'='career_agent_v1'
     and replies ? (trigger_payload#>>'{agentInvocation,replyId}');
 insert into public.talent_messages(user_id,conversation_id,role,message_type,content,payload)
 values(p_user_id,p_conversation_id,'user','career_turn_stop','',jsonb_build_object('hidden',true,'clientRequestIds',p_client_request_ids,'sourceMessageIds',sources)) returning * into receipt;
 update public.talent_messages set payload=coalesce(payload,'{}')||'{"careerTurnStopped":true}'
   where user_id=p_user_id and conversation_id=p_conversation_id and role='user' and sources @> jsonb_build_array(id);
 -- Resolve visible questions before closing their owning work. Old approvals
 -- then fail the existing resolved-form/revision checks instead of restarting it.
 for item in select * from public.read_open_career_forms(p_user_id,p_conversation_id) loop
   perform public.write_career_form(p_user_id,p_conversation_id,'resolve',(item.payload->>'formId')::bigint,
     (item.payload->>'revision')::integer,null,'{"reason":"User stopped the conversation work"}','', 'stop:'||receipt.id||':'||item.id);
 end loop;
 update public.talent_external_operations set status='cancelled',revision=revision+1,updated_at=now(),result=result||'{"note":"User stopped the conversation work"}'
   where user_id=p_user_id and conversation_id=p_conversation_id and kind='delegated_work' and status not in ('completed','cancelled');
 update public.talent_external_operations set status='completed',updated_at=now(),result=result||'{"cancelled":true}'
   where user_id=p_user_id and conversation_id=p_conversation_id and kind='career_invocation' and status<>'completed'
     and coalesce(request->>'cleanup','false')<>'true' and not request ? 'cleanup_browser_session';
 -- What each reply had already done is kept with the request it answered before its checkpoint goes:
 -- the next reply reads it there instead of searching and saving again (2026-11-26).
 for item in select c.key reply_id,c.value checkpoint from public.talent_agent_runtime r,jsonb_each(coalesce(r.state->'checkpoints','{}')) c
   where r.user_id=p_user_id and r.conversation_id=p_conversation_id loop
   perform public.keep_career_unfinished_work(p_user_id,p_conversation_id,item.reply_id,item.checkpoint,'stopped',sources);
 end loop;
 -- Release leases immediately, retaining guide state and completed effects.
 update public.talent_agent_runtime set state=(state-'checkpoint')||jsonb_build_object('activeReply',null,'checkpoints','{}'::jsonb,
   'completedReplyIds',coalesce(state->'completedReplyIds','{}')||coalesce((select jsonb_object_agg(value,coalesce((state->>'completedSequence')::bigint,0)) from jsonb_array_elements_text(replies)),'{}'))
   where user_id=p_user_id and conversation_id=p_conversation_id;
 update public.talent_agent_work_runtime r set state=(r.state-'checkpoint')||'{"activeReply":null,"checkpoints":{}}'
   where r.user_id=p_user_id and exists(select 1 from public.talent_external_operations w where w.id=r.work_id and w.conversation_id=p_conversation_id and w.status='cancelled');
 -- Persist remote cleanup with the Stop, so a disconnected tab cannot lose it.
 if jsonb_array_length(replies)>0 then
   cleanup:=public.queue_career_invocation(p_user_id,p_conversation_id,null,null,'stop-cleanup:'||receipt.id);
   update public.talent_external_operations set request=request||jsonb_build_object('cleanup',true,'cancel_reply_ids',replies) where id=cleanup;
 end if;
 for item in select id from public.talent_external_operations where user_id=p_user_id and conversation_id=p_conversation_id and kind='browser_session' and status<>'closed' loop
   cleanup:=public.queue_career_invocation(p_user_id,p_conversation_id,null,null,'stop-browser-cleanup:'||receipt.id||':'||item.id);
   update public.talent_external_operations set request=request||jsonb_build_object('cleanup_browser_session',item.id) where id=cleanup;
 end loop;
 select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]') into stopped from public.talent_messages m
   where user_id=p_user_id and conversation_id=p_conversation_id and sources @> jsonb_build_array(id);
 update public.talent_external_operations set status='cancelled',updated_at=now() where user_id=p_user_id and conversation_id=p_conversation_id
   and kind in ('career_dependency','career_event') and status not in ('completed','cancelled');
 return jsonb_build_object('userMessages',stopped);
end $$;

create or replace function public.record_career_invocation_failure(
  p_user_id uuid,
  p_conversation_id uuid,
  p_invocation_id uuid,
  p_error text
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
  error_text text := left(coalesce(nullif(btrim(p_error), ''), 'Execution failed'), 2000);
begin
  perform 1 from public.talent_conversations where id = p_conversation_id and user_id = p_user_id for update;
  if not found then return jsonb_build_object('state', 'gone'); end if;
  select * into item from public.talent_external_operations
    where id = p_invocation_id and user_id = p_user_id and conversation_id = p_conversation_id
      and kind = 'career_invocation' and status <> 'completed'
    for update;
  if not found then return jsonb_build_object('state', 'gone'); end if;

  if item.parent_id is null then
    select state into runtime from public.talent_agent_runtime
      where conversation_id = p_conversation_id and user_id = p_user_id;
  else
    select state into runtime from public.talent_agent_work_runtime
      where work_id = item.parent_id and user_id = p_user_id;
  end if;
  progress := md5(coalesce(runtime #> array['checkpoints', reply_id], 'null'::jsonb)::text);
  previous := item.provider_refs -> 'failures';
  failures := case
    when previous is not null and previous ->> 'progress' = progress
      then coalesce((previous ->> 'count')::integer, 0) + 1
    else 1
  end;

  if failures <= array_length(waits, 1) then
    next_at := now() + make_interval(secs => waits[failures]);
    update public.talent_external_operations
      set provider_refs = provider_refs
        || jsonb_build_object(
          'failures', jsonb_build_object(
            'count', failures, 'progress', progress, 'lastError', error_text,
            'lastFailedAt', now(), 'nextAttemptAt', next_at),
          'dispatch_after', next_at),
        updated_at = now()
      where id = item.id;
    return jsonb_build_object('state', 'retry', 'count', failures,
      'retryAfterSeconds', waits[failures]);
  end if;

  -- Give up: the invocation is finished as failed and its inputs are marked,
  -- so the conversation shows the failure and accepts the next input.
  update public.talent_external_operations
    set status = 'completed',
      provider_refs = provider_refs || jsonb_build_object('failures', jsonb_build_object(
        'count', failures, 'progress', progress, 'lastError', error_text, 'lastFailedAt', now())),
      result = result || jsonb_build_object('failed', true, 'lastError', error_text),
      updated_at = now()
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

revoke all on function public.stop_career_conversation(uuid,uuid,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.stop_career_conversation(uuid,uuid,jsonb,bigint) to service_role;
revoke all on function public.record_career_invocation_failure(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.record_career_invocation_failure(uuid, uuid, uuid, text) to service_role;
