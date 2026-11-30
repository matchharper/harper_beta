-- Keep admission, claim and final delivery on the existing durable inbox.
create function public.admit_career_chat_input(
  p_user_id uuid,p_conversation_id uuid,p_content text,p_message_type text,p_payload jsonb,p_is_mobile boolean default null
) returns jsonb language plpgsql set search_path='' as $$
declare source jsonb; invocation jsonb;
begin
  source:=public.admit_career_request(p_user_id,p_conversation_id,p_content,p_message_type,p_payload,p_is_mobile);
  select to_jsonb(i) into invocation
    from public.talent_external_operations i
    where i.user_id=p_user_id and i.conversation_id=p_conversation_id and i.kind='career_invocation'
      and i.parent_id is null and i.status<>'completed'
      and i.request->>'execution_environment'=public.career_execution_environment()
      and i.request->'input_message_ids' @> jsonb_build_array((source->>'id')::bigint)
    order by i.created_at,i.id limit 1;
  return jsonb_build_object('source',source,'invocation',invocation);
end $$;

create function public.claim_career_chat_inputs(
  p_user_id uuid,p_conversation_id uuid,p_invocation_id uuid,p_claim_id text,p_cached jsonb default '{}'
) returns jsonb language plpgsql set search_path='' as $$
declare claimed jsonb; prepared jsonb;
begin
  claimed:=public.claim_career_inbox(p_user_id,p_conversation_id,p_invocation_id,p_claim_id);
  if claimed->>'accepted'='true' then
    prepared:=public.read_career_inbox_context(p_user_id,p_conversation_id,p_invocation_id,p_cached);
  end if;
  return jsonb_build_object('claim',claimed,'prepared',prepared);
end $$;

create function public.commit_career_chat_reply(
  p_user_id uuid,p_conversation_id uuid,p_invocation_id uuid,p_claim_id text,
  p_record jsonb,p_handbooks jsonb,p_update_conversation boolean,p_observed_browser_returns jsonb,p_message jsonb
) returns jsonb language plpgsql set search_path='' as $$
declare source_id bigint; reply_id text:='invocation:'||p_invocation_id;
  final_row public.talent_messages; invocation public.talent_external_operations; completion jsonb;
begin
  -- Stop, admission and completion serialize on this same conversation.
  perform 1 from public.talent_conversations where id=p_conversation_id and user_id=p_user_id for update;
  if not found then raise exception 'Conversation unavailable'; end if;

  select * into invocation from public.talent_external_operations
    where id=p_invocation_id and user_id=p_user_id and conversation_id=p_conversation_id
      and kind='career_invocation' and parent_id is null
      and coalesce(request->>'execution_environment','production')=public.career_execution_environment() for update;
  if not found then raise exception 'Conversation inbox unavailable'; end if;
  source_id:=(invocation.request->>'source_message_id')::bigint;

  select * into final_row from public.talent_messages
    where user_id=p_user_id and conversation_id=p_conversation_id and role='assistant' and message_type='chat'
      and payload->>'careerTextReplyId'=reply_id order by id desc limit 1;
  if invocation.status='completed' and final_row.id is not null then
    return jsonb_build_object('message',to_jsonb(final_row),'completionEmail',false);
  end if;

  if exists(select 1 from public.talent_users where user_id=p_user_id and deleted_at is not null)
    or not exists(select 1 from public.talent_messages where id=source_id and user_id=p_user_id
      and conversation_id=p_conversation_id and role='user' and coalesce(payload->>'careerTurnStopped','false')<>'true')
    or invocation.status='completed' then
    return '{"stopped":true}'::jsonb;
  end if;
  perform 1 from public.talent_agent_runtime where user_id=p_user_id and conversation_id=p_conversation_id
    and state#>>'{activeReply,replyId}'=reply_id and state#>>'{activeReply,claimId}'=p_claim_id
    for update;
  if not found then raise exception 'Career reply claim lost before completion'; end if;

  if final_row.id is null then
    insert into public.talent_messages(conversation_id,user_id,role,message_type,content,thinking_logs,payload,is_mobile)
    values(p_conversation_id,p_user_id,'assistant','chat',p_message->>'content',p_message->'thinking_logs',
      coalesce(p_message->'payload','{}')||jsonb_build_object('careerTextReplyId',reply_id),
      (p_message->>'is_mobile')::boolean)
    returning * into final_row;
  end if;
  completion:=public.finish_career_chat_execution(p_user_id,p_conversation_id,p_invocation_id,
    p_claim_id,p_record,p_handbooks,p_update_conversation,p_observed_browser_returns);
  return completion||jsonb_build_object('message',to_jsonb(final_row),
    'completionEmail',coalesce(invocation.request->'completionEmail'='true'::jsonb,false)
      and not (invocation.request ? 'completionEmailSettled'));
end $$;

revoke all on function public.admit_career_chat_input(uuid,uuid,text,text,jsonb,boolean),
  public.claim_career_chat_inputs(uuid,uuid,uuid,text,jsonb),
  public.commit_career_chat_reply(uuid,uuid,uuid,text,jsonb,jsonb,boolean,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.admit_career_chat_input(uuid,uuid,text,text,jsonb,boolean),
  public.claim_career_chat_inputs(uuid,uuid,uuid,text,jsonb),
  public.commit_career_chat_reply(uuid,uuid,uuid,text,jsonb,jsonb,boolean,jsonb,jsonb) to service_role;
