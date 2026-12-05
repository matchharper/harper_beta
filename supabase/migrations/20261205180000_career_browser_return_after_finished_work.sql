-- harper_incidents #155: a delegated run handed its browser to the person to sign in and reported, and the Harper
-- runtime finished its work (work/output.ts). Their Done then failed with 'Work is closed' and nothing went on
-- (17 sessions, 11/29~12/5). A run that leaves a browser with the person now waits instead; a return for work that
-- already finished (those sessions, or a run that finished while the person was operating) goes to the conversation,
-- as a return for a browser with no work does. A return for cancelled work is still refused.
create or replace function public.return_career_browser_control(p_user_id uuid, p_conversation_id uuid, p_session_id uuid, p_revision bigint)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare session public.talent_external_operations; run public.talent_external_operations;
  invocation public.talent_external_operations; work public.talent_external_operations;
  source bigint; owning_work uuid; reply text; target uuid; event jsonb; runtime jsonb;
begin
 perform 1 from public.talent_conversations where id=p_conversation_id and user_id=p_user_id for update;
 if not found then raise exception 'Conversation unavailable'; end if;
 select * into session from public.talent_external_operations where id=p_session_id and user_id=p_user_id
   and conversation_id=p_conversation_id and kind='browser_session' for update;
 if not found then raise exception 'Browser session unavailable'; end if;
 if session.status<>'human' and session.provider_refs#>>'{control_return,revision}'=p_revision::text then
   return to_jsonb(session);
 end if;
 if session.status<>'human' or session.revision<>p_revision then raise exception 'Browser control changed; refresh before returning control'; end if;
 select * into run from public.talent_external_operations where id=(session.provider_refs->>'current_execution_id')::uuid
   and parent_id=session.id and user_id=p_user_id and kind='browser_run';
 if found and run.status not in ('completed','cancelled','failed') then raise exception 'Automatic browser execution has not stopped'; end if;
 source:=coalesce((run.request->>'source_message_id')::bigint,(session.request->>'source_message_id')::bigint);
 owning_work:=coalesce((run.request->>'work_id')::uuid,(session.request->>'work_id')::uuid);
 if owning_work is not null then
   select * into work from public.talent_external_operations where id=owning_work and user_id=p_user_id
     and conversation_id=p_conversation_id and kind='delegated_work' for update;
   if not found or work.status='cancelled' then raise exception 'Work is closed'; end if;
   source:=coalesce(source,(work.request->'source_refs'->>0)::bigint);
   -- Finished work has no run left to continue; the conversation that delegated it picks the browser up.
   if work.status='completed' then owning_work:=null; end if;
 end if;
 perform 1 from public.talent_messages where id=source and user_id=p_user_id and conversation_id=p_conversation_id
   and role='user' and coalesce(payload->>'careerTurnStopped','false')<>'true';
 if not found then raise exception 'Original browser request unavailable or stopped'; end if;
 if exists(select 1 from public.talent_users where user_id=p_user_id and deleted_at is not null) then raise exception 'Account is closed'; end if;
 reply:=run.request->>'reply_id';
 -- Also recover sessions made before reply_id was retained on browser runs.
 if reply is null then
   select payload->>'artifactReplyId' into reply from public.talent_messages where user_id=p_user_id
     and conversation_id=p_conversation_id and message_type='browser_session' and payload->>'session_id'=session.id::text
     order by id desc limit 1;
 end if;
 if reply like 'invocation:%' then
   select * into invocation from public.talent_external_operations where id=substring(reply from 12)::uuid
     and user_id=p_user_id and conversation_id=p_conversation_id and kind='career_invocation'
     and parent_id is not distinct from owning_work and status<>'completed' for update;
   if found then
     if owning_work is null then
       select state into runtime from public.talent_agent_runtime where user_id=p_user_id and conversation_id=p_conversation_id;
     else
       select state into runtime from public.talent_agent_work_runtime where user_id=p_user_id and work_id=owning_work;
     end if;
     if not coalesce(runtime->'completedReplyIds','{}') ? reply then target:=invocation.id; end if;
   end if;
 end if;
 event:=jsonb_build_object('session_id',session.id,'revision',p_revision);
 if owning_work is null then
   target:=public.queue_career_event(p_user_id,p_conversation_id,source,'browser_control',session.id,p_revision);
 elsif target is null then
   target:=public.queue_career_invocation(p_user_id,p_conversation_id,source,owning_work,'browser-return:'||session.id||':'||p_revision);
 end if;
 if target is null then raise exception 'Original browser request was stopped'; end if;
 if owning_work is not null then
 update public.talent_external_operations set request=request||jsonb_build_object('browser_control_returns',coalesce(request->'browser_control_returns','[]')||jsonb_build_array(event)),
   provider_refs=provider_refs-'dispatch_after',updated_at=now() where id=target;
 end if;
 if owning_work is not null then
   update public.talent_external_operations set status=case when status='waiting' then 'ready' else status end,updated_at=now()
     where id=owning_work;
 end if;
 update public.talent_external_operations set status='idle',revision=revision+1,updated_at=now(),
   provider_refs=provider_refs||jsonb_build_object('control_return',event||jsonb_build_object('invocation_id',target)),
   result=result||jsonb_build_object('requested_action','resume','control_source','user',
     'summary','The user returned browser control. The current page and external outcome have not yet been checked.')
   where id=session.id returning * into session;
 return to_jsonb(session);
end $function$;

revoke all on function public.return_career_browser_control(uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.return_career_browser_control(uuid,uuid,uuid,bigint) to service_role;
