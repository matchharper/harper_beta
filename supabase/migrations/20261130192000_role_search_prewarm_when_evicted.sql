-- role_search_prewarm read all of role_search (1.38 GB with its keyword TOAST) every minute, ~3.3 s each
-- time, even while every page was already in memory. It now counts the table's pages in shared buffers
-- first and reads the relations again only when fewer than 98% of a relation's pages are there.
create or replace function public.role_search_prewarm()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rel regclass;
  cached bigint;
  total bigint;
begin
  for rel in
    select unnest(array['public.role_search'::regclass, 'public.role_search_pkey'::regclass])
    union all
    select reltoastrelid::regclass from pg_catalog.pg_class
      where oid = 'public.role_search'::regclass and reltoastrelid <> 0
  loop
    total := pg_catalog.pg_relation_size(rel) / 8192;
    if total = 0 then continue; end if;
    select count(*) into cached from extensions.pg_buffercache b
      where b.relfilenode = pg_catalog.pg_relation_filenode(rel)
        and b.reldatabase = (select oid from pg_catalog.pg_database where datname = pg_catalog.current_database());
    if cached < total * 0.98 then
      perform extensions.pg_prewarm(rel);
    end if;
  end loop;
end
$$;
revoke all on function public.role_search_prewarm() from public, anon, authenticated;
