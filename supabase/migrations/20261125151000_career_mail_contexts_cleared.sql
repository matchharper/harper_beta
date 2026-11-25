-- Removing a Gmail grant removes what Harper wrote about the person from their mail and they never confirmed
-- (redesign README 6.2 and 6.8: consent covers what was learned from the mailbox). Notes and search receipts
-- written from mail were already removed (20261119210000, 20261116081510); USER.md and companies/ rows
-- (talent_contexts) stayed. A row whose latest source is still a mail read is removed; a row the person
-- confirmed in conversation since then carries a later source and stays.
begin;

create or replace function public.clear_career_mail_contexts_v1() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.provider = 'gmail' and (tg_op = 'DELETE' or new.status is distinct from old.status
      or new.career_mail_sync->>'generation' is distinct from old.career_mail_sync->>'generation') then
    update talent_contexts set deleted_at = now(), updated_at = now(), revision = revision + 1
    where talent_id = old.talent_id and deleted_at is null
      and jsonb_typeof(source_refs) = 'array' and source_refs->-1->>'type' = 'gmail';
  end if;
  return null;
end $$;

drop trigger if exists clear_career_mail_contexts on public.talent_integrations;
create trigger clear_career_mail_contexts after update or delete on public.talent_integrations
  for each row execute function public.clear_career_mail_contexts_v1();

commit;
