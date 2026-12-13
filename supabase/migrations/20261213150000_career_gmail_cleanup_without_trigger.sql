-- A Gmail sync that turns its Composio trigger off stores `trigger_id: null`.
-- Only a stored trigger ID needs provider cleanup. Without one, disconnecting,
-- expiring or replacing the account must still update the connection row.
create or replace function public.career_cleanup_mail_trigger_v1() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 if old.provider='gmail' and nullif(old.career_mail_sync->>'trigger_id','') is not null and (tg_op='DELETE' or new.status<>'active'
   or new.composio_connected_account_id is distinct from old.composio_connected_account_id) then
  insert into talent_external_operations(user_id,kind,idempotency_key,status,request)
   values(old.talent_id,'mail_trigger_cleanup',old.career_mail_sync->>'trigger_id','reserved',
    jsonb_build_object('trigger_id',old.career_mail_sync->>'trigger_id','account_id',old.composio_connected_account_id,'execution_environment',career_execution_environment()))
   on conflict(user_id,kind,idempotency_key) do nothing;
 end if;
 return old;
end $$;
