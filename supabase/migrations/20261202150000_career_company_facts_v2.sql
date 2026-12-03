-- Applied to production 2026-12-02 as version 20261202091303 (adds a function; v1 unchanged).
-- Decision facts of companies for Career: profile and open roles only (2026-12-02).
-- v1 also read where recent joiners came from, leaders, a staff/joined/left count from career records and the
-- person's school and company overlaps. None of those is read any more: headcount and its change come from the
-- employer's standing (National Pension records and LinkedIn size, companies/standing.ts), and the rest cost a
-- random read of experience_user per employee, the largest share of this step's time when the cache was cold.
-- Open roles come from role_search, the search table kept by trigger from company_roles (always warm, prewarmed
-- every minute) instead of company_roles itself (10 GB, heap read per role).
-- v1 stays for the web code already deployed; it can be dropped once nothing calls it.
create or replace function public.career_company_facts_v2(p_workspaces uuid[], p_titles vector default null)
returns table(company_workspace_id uuid, facts jsonb)
language sql stable set search_path to 'public', 'pg_temp' as $$
  with ws as (
    select w.company_workspace_id, w.company_db_id, w.career_url
    from company_workspace w
    where w.company_workspace_id = any(p_workspaces) and not coalesce(w.is_internal, false)
  )
  select ws.company_workspace_id, jsonb_strip_nulls(jsonb_build_object(
    'profile', (select jsonb_strip_nulls(jsonb_build_object('size', c.employee_count_range, 'founded', c.founded_year, 'location', c.location))
                from company_db c where c.id = ws.company_db_id),
    'hiring', jsonb_build_object('openRoles', hiring.open_roles, 'latestPosting', hiring.latest,
      'relatedTitles', hiring.titles, 'careersUrl', ws.career_url)))
  from ws
  left join lateral (
    select count(*) open_roles, max(s.posted_at)::date latest,
      (select jsonb_agg(t.name) from (
         select s2.name from role_search s2
         where s2.company_workspace_id = ws.company_workspace_id and (s2.expires_at is null or s2.expires_at > now())
         order by case when p_titles is null then 1 else s2.embedding <=> p_titles::halfvec(1536) end,
           s2.posted_at desc nulls last
         limit 3) t) titles
    from role_search s
    where s.company_workspace_id = ws.company_workspace_id and (s.expires_at is null or s.expires_at > now())
  ) hiring on true
$$;

revoke all on function public.career_company_facts_v2(uuid[], vector) from public, anon, authenticated;
grant execute on function public.career_company_facts_v2(uuid[], vector) to service_role;
