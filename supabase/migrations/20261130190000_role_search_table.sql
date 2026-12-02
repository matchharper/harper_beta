-- Career external posting search table (docs/company-roles-search-table-design-ko.md).
--
-- role_search holds only postings a search may return, with only the values a search reads. A search
-- filters these rows by its conditions first and then compares every remaining title vector exactly,
-- so no condition or condition combination needs an index of its own. company_roles stays the source:
-- the trigger below keeps this table in the same transaction as every write to it.
--
-- Rows are filled separately (role_search_fill below), in batches, because reading every title vector
-- in one statement holds a long transaction on company_roles.

create extension if not exists pg_prewarm with schema extensions;
create extension if not exists pg_buffercache with schema extensions;

create table if not exists public.role_search (
  role_id uuid primary key references public.company_roles(role_id) on delete cascade,
  company_workspace_id uuid not null,
  country_code text,
  is_intern boolean not null,
  is_parttime boolean not null,
  is_contract boolean not null,
  is_remote boolean not null,
  is_hiring_post boolean not null,
  name text not null,
  seniority_level text,
  posted_at timestamptz,
  expires_at timestamptz,
  salary_min numeric,
  salary_max numeric,
  salary_currency text,
  salary_period text,
  embedding public.halfvec(1536) not null,
  keyword_tsv tsvector
);
-- The vector is read by every search: keep it in the row, not in a separate TOAST table.
alter table public.role_search alter column embedding set storage plain;
create index if not exists role_search_country_idx on public.role_search (country_code);
create index if not exists role_search_company_idx on public.role_search (company_workspace_id);
alter table public.role_search enable row level security;
revoke all on public.role_search from public, anon, authenticated;
grant select on public.role_search to service_role;

-- The same eligibility the search used before (titleIndexEligibility + eligibilitySql's row conditions).
-- expires_at is checked when searching, since it passes without a write.
create or replace function public.role_search_row_eligible(r public.company_roles)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select r.source_type = 'external'
    and coalesce(r.source_provider, '') <> 'user_submitted'
    and not coalesce(r.is_expired, false)
    and r.status is not null
    and r.status not in ('ended', 'expired', 'closed', 'inactive', 'archived')
    and lower(coalesce(r.information->>'testOnly', 'false')) <> 'true'
    and r.title_embedding is not null
    and r.title_embedding_text = r.name
    and r.company_workspace_id is not null
$$;

create or replace function public.sync_role_search()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.role_search_row_eligible(new) then
    insert into public.role_search as s (
      role_id, company_workspace_id, country_code, is_intern, is_parttime, is_contract, is_remote,
      is_hiring_post, name, seniority_level, posted_at, expires_at, salary_min, salary_max,
      salary_currency, salary_period, embedding, keyword_tsv
    ) values (
      new.role_id, new.company_workspace_id, new.country_code,
      public.external_role_has_type(new.type, array['internship','intern','인턴']::text[]),
      public.external_role_has_type(new.type, array['part_time','part-time','part time','파트타임']::text[]),
      public.external_role_has_type(new.type, array['contract','contractor','계약','계약직']::text[]),
      lower(coalesce(new.work_mode, '')) = 'remote',
      coalesce(new.information ? 'hiringPost', false),
      new.name, new.seniority_level, new.posted_at, new.expires_at, new.salary_min, new.salary_max,
      new.salary_currency, new.salary_period, new.title_embedding::public.halfvec(1536), new.opportunity_search_tsv
    )
    on conflict (role_id) do update set
      company_workspace_id = excluded.company_workspace_id, country_code = excluded.country_code,
      is_intern = excluded.is_intern, is_parttime = excluded.is_parttime, is_contract = excluded.is_contract,
      is_remote = excluded.is_remote, is_hiring_post = excluded.is_hiring_post, name = excluded.name,
      seniority_level = excluded.seniority_level, posted_at = excluded.posted_at, expires_at = excluded.expires_at,
      salary_min = excluded.salary_min, salary_max = excluded.salary_max, salary_currency = excluded.salary_currency,
      salary_period = excluded.salary_period, embedding = excluded.embedding, keyword_tsv = excluded.keyword_tsv;
  elsif tg_op = 'UPDATE' then
    delete from public.role_search where role_id = new.role_id;
  end if;
  return null;
end
$$;
revoke all on function public.sync_role_search() from public, anon, authenticated;

drop trigger if exists company_roles_sync_role_search_insert on public.company_roles;
create trigger company_roles_sync_role_search_insert
  after insert on public.company_roles
  for each row execute function public.sync_role_search();

-- Only a change to a value the search reads touches role_search; a collector that rewrites the same
-- values (or only updated_at) does not.
drop trigger if exists company_roles_sync_role_search_update on public.company_roles;
create trigger company_roles_sync_role_search_update
  after update on public.company_roles
  for each row
  when (
    row(old.name, old.title_embedding_text, old.company_workspace_id, old.country_code, old.type, old.work_mode,
        old.status, old.is_expired, old.expires_at, old.source_type, old.source_provider, old.information,
        old.posted_at, old.seniority_level, old.salary_min, old.salary_max, old.salary_currency, old.salary_period,
        old.opportunity_search_tsv)
    is distinct from
    row(new.name, new.title_embedding_text, new.company_workspace_id, new.country_code, new.type, new.work_mode,
        new.status, new.is_expired, new.expires_at, new.source_type, new.source_provider, new.information,
        new.posted_at, new.seniority_level, new.salary_min, new.salary_max, new.salary_currency, new.salary_period,
        new.opportunity_search_tsv)
    or old.title_embedding is distinct from new.title_embedding
  )
  execute function public.sync_role_search();

-- Fills role_search for one slice of role IDs (first hex digit of the UUID), so a fill never reads every
-- title vector in one transaction. Idempotent: rows already there are rewritten from company_roles.
create or replace function public.role_search_fill(p_prefix text)
returns integer
language plpgsql
security definer
set search_path = ''
set statement_timeout = '300s'
as $$
declare filled integer;
begin
  insert into public.role_search as s (
    role_id, company_workspace_id, country_code, is_intern, is_parttime, is_contract, is_remote,
    is_hiring_post, name, seniority_level, posted_at, expires_at, salary_min, salary_max,
    salary_currency, salary_period, embedding, keyword_tsv
  )
  select r.role_id, r.company_workspace_id, r.country_code,
    public.external_role_has_type(r.type, array['internship','intern','인턴']::text[]),
    public.external_role_has_type(r.type, array['part_time','part-time','part time','파트타임']::text[]),
    public.external_role_has_type(r.type, array['contract','contractor','계약','계약직']::text[]),
    lower(coalesce(r.work_mode, '')) = 'remote',
    coalesce(r.information ? 'hiringPost', false),
    r.name, r.seniority_level, r.posted_at, r.expires_at, r.salary_min, r.salary_max,
    r.salary_currency, r.salary_period, r.title_embedding::public.halfvec(1536), r.opportunity_search_tsv
  from public.company_roles r
  -- role_search_row_eligible, spelled out so the fill does not hand whole rows (and their JD text) to a function.
  where r.source_type = 'external'
    and left(r.role_id::text, 1) = p_prefix
    and coalesce(r.source_provider, '') <> 'user_submitted'
    and not coalesce(r.is_expired, false)
    and r.status is not null
    and r.status not in ('ended', 'expired', 'closed', 'inactive', 'archived')
    and lower(coalesce(r.information->>'testOnly', 'false')) <> 'true'
    and r.title_embedding is not null
    and r.title_embedding_text = r.name
    and r.company_workspace_id is not null
  -- Rows of one country sit together, so a one-country search reads fewer pages.
  order by r.country_code, r.role_id
  on conflict (role_id) do update set
    company_workspace_id = excluded.company_workspace_id, country_code = excluded.country_code,
    is_intern = excluded.is_intern, is_parttime = excluded.is_parttime, is_contract = excluded.is_contract,
    is_remote = excluded.is_remote, is_hiring_post = excluded.is_hiring_post, name = excluded.name,
    seniority_level = excluded.seniority_level, posted_at = excluded.posted_at, expires_at = excluded.expires_at,
    salary_min = excluded.salary_min, salary_max = excluded.salary_max, salary_currency = excluded.salary_currency,
    salary_period = excluded.salary_period, embedding = excluded.embedding, keyword_tsv = excluded.keyword_tsv;
  get diagnostics filled = row_count;
  return filled;
end
$$;
revoke all on function public.role_search_fill(text) from public, anon, authenticated;

-- Runs one search statement built by the web (externalRecommendationsV2/roleSearchSql.ts) and returns
-- its rows as one JSON array: one round trip, no PostgREST row cap. Unlike the HNSW search functions,
-- sorting and parallel scans stay on: an exact search sorts by distance.
create or replace function public.career_search_role_table_v1(p_sql text)
returns jsonb
language plpgsql
set search_path = ''
set jit = 'off'
set statement_timeout = '20s'
set work_mem = '64MB'
as $$
declare rows jsonb;
begin
  execute 'select coalesce(jsonb_agg(to_jsonb(result)), ''[]''::jsonb) from (' || p_sql || ') result' into rows;
  return rows;
end
$$;
revoke all on function public.career_search_role_table_v1(text) from public, anon, authenticated;
grant execute on function public.career_search_role_table_v1(text) to service_role;

-- Every search reads the whole table, so it should never wait on disk. Postgres cannot pin a table in
-- memory; reading it again every minute brings back what was evicted and keeps its pages in use.
create or replace function public.role_search_prewarm()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform extensions.pg_prewarm('public.role_search'::regclass);
  perform extensions.pg_prewarm('public.role_search_pkey'::regclass);
  perform extensions.pg_prewarm(reltoastrelid::regclass) from pg_catalog.pg_class
    where oid = 'public.role_search'::regclass and reltoastrelid <> 0;
end
$$;
revoke all on function public.role_search_prewarm() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'role-search-prewarm';
select cron.schedule('role-search-prewarm', '* * * * *', 'select public.role_search_prewarm()');
