-- Harper's delegate can mark work quick (delegate quick): the run uses a cheaper model and only reads.
-- The work keeps that choice in request.pace, which the invocation reads to pick the model and the tools.
-- Same function as 20261113155021 except that start stores pace when given.
create or replace function public.manage_career_work(p_user_id uuid,p_conversation_id uuid,p_action text,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare row public.talent_external_operations; source bigint; refs jsonb; work uuid; cleanup uuid; origin uuid; current_mode boolean; runtime jsonb; origin_source bigint; ref jsonb;
begin
 if exists(select 1 from public.talent_users where user_id=p_user_id and deleted_at is not null) then raise exception 'Account is closed'; end if;
 perform 1 from public.talent_conversations where id=p_conversation_id and user_id=p_user_id for update;
 if not found then raise exception 'Conversation unavailable'; end if;
 refs:=coalesce(p_input->'source_refs','[]');
 for source in select value::text::bigint from jsonb_array_elements(refs) loop
   perform 1 from public.talent_messages where id=source and user_id=p_user_id and conversation_id=p_conversation_id and role='user';
   if not found then raise exception 'User source unavailable'; end if;
   if p_action in ('start','update') and exists(select 1 from public.talent_messages where id=source and payload->>'careerTurnStopped'='true') then
     raise exception 'User stopped this request';
   end if;
 end loop;
 for ref in select value from jsonb_array_elements(coalesce(p_input->'resource_refs','[]')||coalesce(p_input->'context_refs','[]')) loop
  if not public.career_resource_available_v1(p_user_id,ref) then raise exception 'Work resource unavailable'; end if;
 end loop;
 if p_action='start' then
   if coalesce(p_input->>'mode','independent') not in ('current','independent') then raise exception 'Unknown work execution mode'; end if;
   current_mode:=p_input->>'mode'='current';
   if current_mode then
    select state into runtime from public.talent_agent_runtime where conversation_id=p_conversation_id and user_id=p_user_id for update;
    if runtime#>>'{activeReply,claimId}' is distinct from p_input->>'claim_id' or runtime#>>'{activeReply,replyId}' is distinct from p_input->>'origin_reply_id'
      or not coalesce((runtime#>>'{activeReply,expiresAt}')::timestamptz>now(),false) then raise exception 'Origin execution claim unavailable'; end if;
   end if;
   if coalesce(p_input->>'identity','')='' or coalesce(p_input->>'instruction','')='' or jsonb_array_length(refs)=0 then raise exception 'Work identity, purpose and user source required'; end if;
   select * into row from public.talent_external_operations where user_id=p_user_id and kind='delegated_work' and idempotency_key=p_input->>'identity';
   if found then return to_jsonb(row); end if;
   insert into public.talent_external_operations(user_id,conversation_id,kind,idempotency_key,status,request)
   values(p_user_id,p_conversation_id,'delegated_work',p_input->>'identity',case when current_mode then 'running' else 'ready' end,jsonb_build_object('instruction',p_input->>'instruction','target',p_input->>'target','source_refs',refs,'origin_reply_id',p_input->>'origin_reply_id','execution_route',case when current_mode then 'origin' else 'independent' end,'resource_refs',coalesce(p_input->'resource_refs','[]'),'context_refs',coalesce(p_input->'context_refs','[]'))
      ||case when p_input->>'pace'='quick' then '{"pace":"quick"}'::jsonb else '{}'::jsonb end) returning * into row;
 else
   work:=(p_input->>'work_id')::uuid;
   select * into row from public.talent_external_operations where id=work and user_id=p_user_id and kind='delegated_work' for update;
   if not found then raise exception 'Work unavailable'; end if;
   if row.revision is distinct from (p_input->>'expected_revision')::bigint then raise exception 'Work revision conflict; read current work'; end if;
   if p_action not in ('update','wait','finish','cancel') then raise exception 'Unknown work action'; end if;
   if p_action in ('update','cancel') and jsonb_array_length(refs)=0 then raise exception 'User source required'; end if;
   current_mode:=row.request->>'execution_route'='origin';
   if p_action in ('wait','finish') then
    if current_mode then
     select state into runtime from public.talent_agent_runtime where conversation_id=row.conversation_id and user_id=p_user_id for update;
     if p_conversation_id<>row.conversation_id or runtime#>>'{activeReply,claimId}' is distinct from p_input->>'claim_id'
       or runtime#>>'{activeReply,replyId}' is distinct from p_input->>'origin_reply_id'
       or not coalesce((runtime#>>'{activeReply,expiresAt}')::timestamptz>now(),false) then raise exception 'Origin execution claim unavailable'; end if;
    elsif p_input->>'caller_work_id' is distinct from row.id::text or p_conversation_id<>row.conversation_id then
     raise exception 'Only the executing work may report its outcome';
    end if;
   end if;
   if row.status in ('completed','cancelled') then raise exception 'Work is closed; read its outcome before a new request'; end if;
   update public.talent_external_operations set
     status=case p_action when 'update' then 'ready' when 'wait' then 'waiting' when 'finish' then 'completed' else 'cancelled' end,
     request=(case when p_action='update' then request||jsonb_build_object('change',p_input->>'instruction','source_refs',coalesce(request->'source_refs','[]')||refs,
       'change_conversation_id',p_conversation_id) else request end)
       ||case when p_input ? 'waiting_on' then jsonb_build_object('waiting_on',p_input->'waiting_on') else '{}'::jsonb end
       ||case when p_input ? 'context_refs' then jsonb_build_object('context_refs',p_input->'context_refs') else '{}'::jsonb end
       ||case when p_input ? 'resource_refs' then jsonb_build_object('resource_refs',p_input->'resource_refs') else '{}'::jsonb end,
     result=result||jsonb_build_object('note',p_input->>'note','refs',coalesce(p_input->'refs','[]')),
     revision=revision+1,updated_at=now()
     where id=row.id returning * into row;
 end if;
 origin:=row.conversation_id;
 origin_source:=(row.request->'source_refs'->>0)::bigint;
 if current_mode then
  -- Current execution already owns start. Later changes return to that origin's
  -- inbox; they never silently turn into an independent delegate.
  if p_action in ('update','cancel') then
   perform public.queue_career_event(p_user_id,origin,origin_source,'work_update',row.id,row.revision);
  end if;
 elsif p_action in ('start','update') then
   perform public.queue_career_invocation(p_user_id,origin,origin_source,row.id,'work:'||row.id||':'||row.revision);
 elsif p_action in ('wait','finish','cancel') then
   cleanup:=public.queue_career_invocation(p_user_id,origin,origin_source,row.id,'cleanup:'||row.id||':'||row.revision);
   update public.talent_external_operations set request=request||'{"cleanup":true}' where id=cleanup;
 end if;
 return to_jsonb(row);
end $$;
