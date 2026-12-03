-- A company Career adds for one talent that matches no shared company record
-- (company_workspace) or directory entry (company_db) stays with that talent:
-- other talents do not find it in search, see its postings or get it recommended.
-- Before this, every unmatched name or address became a shared row, and the same
-- company was added again and again (2026-12-03: 2,870 new rows since 11/20, 424
-- of them a name Harper already had).
--
-- One resolver now decides for every path that adds a company: the shared record
-- the target matches (career_resolve_public_company_v1, which also matches another
-- address on the company's own domain), the directory entry's record, or the
-- talent's own unmatched record. Collectors that have no talent (p_talent_id null)
-- still add shared rows after the same match.

alter table public.company_workspace add column if not exists private_to_talent_id uuid;
comment on column public.company_workspace.private_to_talent_id is
  'The talent a company was added for when it matched no shared company or directory entry. Other talents do not see it; null is shared.';
create index if not exists company_workspace_private_to_talent_idx
  on public.company_workspace (private_to_talent_id) where private_to_talent_id is not null;

-- The registrable domain of an address (careers.example.co.kr -> example.co.kr).
-- Null for sites many companies share, where the domain names the host.
create or replace function public.career_company_domain_key_v1(p_url text) returns text
language plpgsql immutable strict set search_path to 'public','pg_temp' as $function$
declare host text; parts text[]; n integer; d text;
begin
  host:=regexp_replace(lower((regexp_match(btrim(p_url),'^(?:[a-z][a-z0-9+.-]*://)?([^/?#@:[:space:]]+)','i'))[1]),'^www\.','');
  parts:=string_to_array(host,'.'); n:=coalesce(array_length(parts,1),0);
  if n<2 then return null; end if;
  d:=case when n>=3 and length(parts[n])=2 and parts[n-1]=any(array['co','com','or','ne','ac','go','re','net','org','gov','edu'])
    then parts[n-2]||'.'||parts[n-1]||'.'||parts[n] else parts[n-1]||'.'||parts[n] end;
  if d=any(array['linkedin.com','linktr.ee','bit.ly','lnkd.in','notion.site','notion.so','oopy.io','github.io','github.com','gitbook.io','vercel.app','netlify.app','pages.dev','web.app','firebaseapp.com','herokuapp.com','webflow.io','framer.website','framer.ai','wixsite.com','squarespace.com','carrd.co','super.site','imweb.me','litt.ly','inpock.co.kr','tistory.com','blogspot.com','wordpress.com','medium.com','substack.com','myshopify.com','google.com','naver.com','kakao.com','daum.net','apple.com','facebook.com','instagram.com','youtube.com','x.com','twitter.com','wikipedia.org','crunchbase.com','wanted.co.kr','rocketpunch.com','saramin.co.kr','jobkorea.co.kr','catch.co.kr','linkareer.com','zighang.com','greetinghr.com','ninehire.site','greenhouse.io','lever.co','ashbyhq.com','workable.com','recruitee.com','teamtailor.com','smartrecruiters.com','myworkdayjobs.com','bamboohr.com','breezy.hr','wellfound.com','indeed.com','glassdoor.com']) then return null; end if;
  return d;
end $function$;
create index if not exists company_workspace_homepage_domain_idx
  on public.company_workspace (public.career_company_domain_key_v1(homepage_url));

create or replace function public.career_company_workspace_public_v1(w company_workspace)
 returns boolean language sql stable set search_path to 'public','pg_temp' as $function$
  select w.private_to_talent_id is null
    and (not coalesce(w.is_internal,false) or exists(select from company_datas d where d.company_workspace_id=w.company_workspace_id))
$function$;

-- A directory entry's home is its shared record; an unmatched record is never another company's home.
create or replace function public.career_company_home_v1(p_workspace uuid)
 returns uuid language sql stable set search_path to 'public','pg_temp' as $function$
  select coalesce((
    select s.company_workspace_id from company_workspace w
      join company_workspace s on s.company_db_id=w.company_db_id
    where w.company_workspace_id=p_workspace and w.company_db_id is not null
    order by (s.private_to_talent_id is null) desc,
      exists(select from company_datas d where d.company_workspace_id=s.company_workspace_id) desc,
      coalesce(s.is_internal,false), s.created_at, s.company_workspace_id
    limit 1), (select company_workspace_id from company_workspace where company_workspace_id=p_workspace))
$function$;

CREATE OR REPLACE FUNCTION public.career_resolve_public_company_v1(p_target jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  kind text:=p_target->>'kind'; home uuid; homes uuid[]; directory bigint[];
  name_key text:=nullif(lower(btrim(p_target->>'name')),'');
  website_key text:=career_company_url_key_v1(p_target->>'officialWebsite');
  linkedin_key text:=career_company_url_key_v1(p_target->>'linkedinUrl');
  domain_key text:=career_company_domain_key_v1(p_target->>'officialWebsite');
  linkedin_id bigint:=case when pg_input_is_valid(p_target->>'linkedinCompanyId','bigint') then (p_target->>'linkedinCompanyId')::bigint end;
begin
  if kind in ('company','company_workspace','company_datum') and
    pg_input_is_valid(p_target->>'id',case when kind='company' then 'bigint' else 'uuid' end) is distinct from true then
    return '{"status":"missing"}';
  end if;
  if kind='company_workspace' then
    select career_company_home_v1(w.company_workspace_id) into home from company_workspace w
      where w.company_workspace_id=(p_target->>'id')::uuid and career_company_workspace_public_v1(w);
  elsif kind='company_datum' then
    select company_workspace_id into home from company_datas where id=(p_target->>'id')::uuid;
  elsif kind='company' then
    select career_company_home_v1(company_workspace_id) into home from company_workspace
      where company_db_id=(p_target->>'id')::bigint order by coalesce(is_internal,false), created_at, company_workspace_id limit 1;
    -- A workspace recorded before its directory entry is the same company when their links match.
    if home is null then
      select career_company_home_v1(w.company_workspace_id) into home from company_workspace w
        join company_db c on c.id=(p_target->>'id')::bigint
        where w.company_db_id is null and career_company_workspace_public_v1(w)
          and (career_company_site_key_v1(w.homepage_url)=career_company_site_key_v1(c.website_url)
            or career_company_site_key_v1(w.linkedin_url)=career_company_site_key_v1(c.linkedin_url))
        order by w.created_at, w.company_workspace_id limit 1;
    end if;
    if home is null then directory:=array(select id from company_db where id=(p_target->>'id')::bigint); end if;
  elsif kind is not null then return '{"status":"missing"}';
  else
    if website_key is not null or linkedin_key is not null or linkedin_id is not null then
      homes:=array(select distinct career_company_home_v1(w.company_workspace_id) from company_workspace w
        where career_company_workspace_public_v1(w) and (
          w.company_db_id in (select c.id from company_db c where career_company_url_key_v1(c.website_url)=website_key
            or career_company_url_key_v1(c.linkedin_url)=linkedin_key or c.linkedin_company_id=linkedin_id)
          or career_company_site_key_v1(w.homepage_url)=career_company_site_key_v1(p_target->>'officialWebsite')
          or career_company_site_key_v1(w.linkedin_url)=career_company_site_key_v1(p_target->>'linkedinUrl')));
      if cardinality(homes)=0 then
        directory:=array(select c.id from company_db c where career_company_url_key_v1(c.website_url)=website_key
          or career_company_url_key_v1(c.linkedin_url)=linkedin_key or c.linkedin_company_id=linkedin_id order by c.id);
      end if;
    end if;
    -- Another address on the same domain (careers.example.com, example.com/en) is the
    -- company that has that domain as its site, when only one company has it.
    if coalesce(cardinality(homes),0)=0 and coalesce(cardinality(directory),0)=0 and domain_key is not null then
      homes:=array(select distinct career_company_home_v1(w.company_workspace_id) from company_workspace w
        where career_company_workspace_public_v1(w) and career_company_domain_key_v1(w.homepage_url)=domain_key);
    end if;
    -- A name alone, or a name whose official link is not yet stored. A stored
    -- different website identifies a different company with the same name.
    if coalesce(cardinality(homes),0)=0 and coalesce(cardinality(directory),0)=0 and name_key is not null then
      homes:=array(select distinct career_company_home_v1(w.company_workspace_id) from company_workspace w
        left join company_db c on c.id=w.company_db_id
        where career_company_workspace_public_v1(w)
          and name_key in (lower(btrim(w.company_name)),lower(btrim(w.published_name)),lower(btrim(c.name)))
          and (website_key is null or coalesce(career_company_url_key_v1(w.homepage_url),career_company_url_key_v1(c.website_url)) is null));
      if cardinality(homes)=0 then
        directory:=array(select c.id from company_db c where lower(btrim(c.name))=name_key
          and (website_key is null or career_company_url_key_v1(c.website_url) is null) order by c.id);
      end if;
    end if;
    if cardinality(homes)=1 then home:=homes[1]; end if;
  end if;

  if home is not null then return jsonb_build_object('status','found')||career_company_home_json_v1(home); end if;
  if cardinality(homes)>1 then
    return jsonb_build_object('status','ambiguous','candidates',
      (select jsonb_agg(career_company_home_json_v1(h) order by h) from unnest(homes) h));
  end if;
  if cardinality(directory)=1 then
    return (select jsonb_build_object('status','found')||jsonb_strip_nulls(jsonb_build_object('companyRef',career_company_ref_v1(c),
      'name',c.name,'website',c.website_url,'linkedinUrl',c.linkedin_url,'linkedinCompanyId',c.linkedin_company_id::text))
      from company_db c where c.id=directory[1]);
  end if;
  if cardinality(directory)>1 then
    return jsonb_build_object('status','ambiguous','candidates',(select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'companyRef',career_company_ref_v1(c),'name',c.name,'website',c.website_url,'linkedinUrl',c.linkedin_url,
      'linkedinCompanyId',c.linkedin_company_id::text)) order by c.id) from company_db c where c.id=any(directory)));
  end if;
  return '{"status":"missing"}';
end $function$;

-- The talent's unmatched company: the one already added for the same site, LinkedIn
-- page, careers page or name (for anyone, so it is not added twice), or a new one.
-- With no talent (a collector) the new row is shared. p_register false only looks
-- at the talent's own rows.
create or replace function public.career_private_company_v1(p_target jsonb, p_talent_id uuid, p_register boolean default true)
returns uuid language plpgsql set search_path to 'public','pg_temp' as $function$
declare
  v_name text:=nullif(btrim(coalesce(p_target->>'name',p_target->>'addAs')),'');
  site text:=career_company_site_key_v1(nullif(btrim(p_target->>'officialWebsite'),''));
  page text:=career_company_site_key_v1(nullif(btrim(p_target->>'linkedinUrl'),''));
  career text:=nullif(btrim(p_target->>'careerUrl'),'');
  w uuid;
begin
  if v_name is null and site is null and page is null then
    raise exception 'A company needs a name, its official site or its LinkedIn company page';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('career-company-name:'||lower(coalesce(v_name,site,page)),0));
  if p_talent_id is not null then
    select company_workspace_id into w from company_workspace
      where private_to_talent_id is not null and (p_register or private_to_talent_id=p_talent_id) and (
        (site is not null and career_company_site_key_v1(homepage_url)=site)
        or (page is not null and career_company_site_key_v1(linkedin_url)=page)
        or (career is not null and career_url=career)
        or (v_name is not null and lower(btrim(company_name))=lower(v_name) and (site is null or homepage_url is null)))
      order by private_to_talent_id=p_talent_id desc, created_at limit 1;
    if w is not null or not p_register then return w; end if;
  elsif not p_register then return null;
  end if;
  insert into company_workspace(company_name,published_name,homepage_url,linkedin_url,career_url,logo_url,
      has_career_page,is_internal,is_scrape_original,private_to_talent_id)
    values(coalesce(v_name,site,page),v_name,nullif(btrim(p_target->>'officialWebsite'),''),nullif(btrim(p_target->>'linkedinUrl'),''),
      career,nullif(btrim(p_target->>'logoUrl'),''),career is not null,false,false,p_talent_id)
    returning company_workspace_id into w;
  return w;
end $function$;

-- Every path that adds a company for a talent: a name, official site, LinkedIn company
-- page or careers page -> the company record to use. "found" is a shared record (or
-- the directory entry's record, made when missing); "private" is the talent's own
-- unmatched record; "missing" only with p_register false.
create or replace function public.career_company_for_talent_v1(p_target jsonb, p_talent_id uuid, p_register boolean default true)
returns jsonb language plpgsql set search_path to 'public','pg_temp' as $function$
declare resolved jsonb; w uuid; c_id bigint; v_name text:=nullif(btrim(p_target->>'name'),'');
begin
  if v_name is not null then perform pg_advisory_xact_lock(hashtextextended('career-company-name:'||lower(v_name),0)); end if;
  resolved:=career_resolve_public_company_v1(p_target-'kind'-'id');
  if resolved->>'status'='found' and resolved->'companyRef'->>'kind'='company_workspace' then
    w:=(resolved->'companyRef'->>'id')::uuid;
  elsif resolved->>'status'='found' and resolved->'companyRef'->>'kind'='company' then
    c_id:=(resolved->'companyRef'->>'id')::bigint;
    select d.company_workspace_id into w from career_company_workspaces_for_directory_v1(array[c_id]) d;
  else
    w:=career_private_company_v1(p_target,p_talent_id,p_register);
    if w is null then return resolved; end if;
    return jsonb_build_object('status','private','isInternal',false)||career_company_home_json_v1(w);
  end if;
  return jsonb_build_object('status','found','isInternal',(select coalesce(is_internal,false) from company_workspace where company_workspace_id=w))
    ||career_company_home_json_v1(w);
end $function$;

CREATE OR REPLACE FUNCTION public.career_write_company_datum_v2(p_target jsonb, p_label text, p_content text, p_source_refs jsonb, p_data_ref jsonb, p_request_id uuid, p_talent_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  refs jsonb; resolved jsonb; w_id uuid; d company_datas; company_id bigint; observation_ids uuid[];
  data_id uuid:=coalesce(case when pg_input_is_valid(p_data_ref->>'id','uuid') then (p_data_ref->>'id')::uuid end,p_request_id,gen_random_uuid());
  v_name text:=nullif(btrim(p_target->>'name'),'');
begin
  if nullif(btrim(p_label),'') is null or nullif(btrim(p_content),'') is null then
    raise exception 'Company material requires a label and content';
  end if;
  if p_data_ref is not null and
    (p_data_ref->>'kind' is distinct from 'company_datum' or p_data_ref->>'id' is null or p_data_ref->>'revision' is null) then
    raise exception 'Editing company material requires its ID and revision';
  end if;
  refs:=career_exact_company_sources_v1(p_source_refs);
  select array_agg((r->>'id')::uuid) into observation_ids from jsonb_array_elements(refs) r;
  -- Serializes the first write for a name, so concurrent writers share one workspace.
  if p_target->>'kind' is null and v_name is not null then
    perform pg_advisory_xact_lock(hashtextextended('career-company-name:'||lower(v_name),0));
  end if;
  resolved:=career_resolve_public_company_v1(p_target);

  if resolved->>'status'='found' and resolved->'companyRef'->>'kind'='company_workspace' then
    w_id:=(resolved->'companyRef'->>'id')::uuid;
  elsif resolved->>'status'='found' and resolved->'companyRef'->>'kind'='company' and p_data_ref is null then
    company_id:=(resolved->'companyRef'->>'id')::bigint;
    perform pg_advisory_xact_lock(hashtextextended('career-company-directory:'||company_id,0));
    select career_company_home_v1(company_workspace_id) into w_id from company_workspace
      where company_db_id=company_id order by coalesce(is_internal,false), created_at, company_workspace_id limit 1;
    if w_id is null then
      insert into company_workspace(company_name,company_db_id,homepage_url,linkedin_url,is_internal,is_scrape_original,has_career_page)
        select coalesce(c.name,v_name),c.id,coalesce(c.website_url,nullif(btrim(p_target->>'officialWebsite'),'')),
          coalesce(c.linkedin_url,nullif(btrim(p_target->>'linkedinUrl'),'')),false,false,false from company_db c where c.id=company_id
        returning company_workspace_id into w_id;
    end if;
  elsif resolved->>'status'='missing' and p_target->>'kind' is null and v_name is not null and p_data_ref is null then
    -- A company no shared record or directory entry matches stays with the talent who added it.
    w_id:=career_private_company_v1(p_target,p_talent_id,true);
  else
    return resolved;
  end if;
  perform 1 from company_workspace where company_workspace_id=w_id for update;
  if p_target->>'kind'='company' then
    update company_workspace set company_db_id=(p_target->>'id')::bigint
      where company_workspace_id=w_id and company_db_id is null;
  end if;

  select * into d from company_datas where id=data_id for update;
  if found and d.company_workspace_id<>w_id then raise exception 'Material belongs to another company'; end if;
  if p_data_ref is not null and d.id is null then return '{"status":"missing"}'; end if;
  if p_data_ref is null and d.id is null and p_label='summary' then
    select * into d from company_datas where company_workspace_id=w_id and label='summary' for update;
  end if;
  if d.id is not null then
    if (p_data_ref is null or d.revision::text is distinct from p_data_ref->>'revision') and (d.label,d.content,d.source_refs) is not distinct from (p_label,p_content,refs) then
      return jsonb_build_object('status','unchanged')||career_company_home_json_v1(w_id)||career_company_datum_json_v1(d);
    end if;
    if p_data_ref is null or d.revision::text is distinct from p_data_ref->>'revision' then
      return jsonb_build_object('status','conflict','current',career_company_datum_json_v1(d),
        'dataRef',career_company_datum_json_v1(d)->'dataRef')||career_company_home_json_v1(w_id);
    end if;
    if p_label='summary' and d.label<>'summary' and exists(select from company_datas where company_workspace_id=w_id and label='summary') then
      raise exception 'Company summary already exists';
    end if;
    update company_datas set label=p_label,content=p_content,source_refs=refs,
      checked_at=clock_timestamp(),updated_at=clock_timestamp(),revision=revision+1 where id=d.id returning * into d;
  else
    insert into company_datas(id,company_workspace_id,label,content,source_refs)
      values(data_id,w_id,p_label,p_content,refs) returning * into d;
  end if;

  update career_public_observations set about_refs=about_refs||jsonb_build_array(jsonb_build_object('kind','company_workspace','id',w_id::text))
    where id=any(observation_ids) and not about_refs @> jsonb_build_array(jsonb_build_object('kind','company_workspace','id',w_id::text));
  -- A directory company's text/vector projection includes its research.
  update company_db set public_context=public_context
    where id=(select company_db_id from company_workspace where company_workspace_id=w_id);
  return jsonb_build_object('status','saved')||career_company_home_json_v1(w_id)||career_company_datum_json_v1(d);
end $function$;

CREATE OR REPLACE FUNCTION public.career_company_blocked_v1(p_talent uuid, p_workspace uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- A company another talent added without a match is not this talent's to see.
  select exists(select 1 from public.company_workspace p where p.company_workspace_id=p_workspace
      and p.private_to_talent_id is not null and p.private_to_talent_id<>p_talent)
    or exists(select 1 from public.talent_setting s, unnest(coalesce(s.blocked_companies,'{}')) b
    where s.user_id=p_talent and (b=p_workspace::text or exists(select 1 from public.company_workspace c
      where c.company_workspace_id=p_workspace and c.company_name ilike '%'||b||'%')));
$function$;

CREATE OR REPLACE FUNCTION public.career_search_companies_v1(p_embedding vector, p_limit integer, p_exclude uuid[] DEFAULT '{}'::uuid[], p_places text[] DEFAULT NULL::text[], p_min_size integer DEFAULT NULL::integer, p_max_size integer DEFAULT NULL::integer)
 RETURNS TABLE(company_workspace_id uuid, distance double precision)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
  return query
  select s.company_workspace_id, (s.embedding <=> p_embedding)::double precision
  from career_company_search s
  join company_workspace w on w.company_workspace_id = s.company_workspace_id
  left join company_db c on c.id = w.company_db_id
  where s.embedding is not null and not coalesce(w.is_internal, false) and w.private_to_talent_id is null
    and not (s.company_workspace_id = any(coalesce(p_exclude, '{}')))
    and (p_places is null or exists (select 1 from unnest(p_places) pl where c.location ilike '%' || pl || '%'))
    and (p_min_size is null or coalesce((c.employee_count_range->>'end')::int, 2147483647) >= p_min_size)
    and (p_max_size is null or coalesce((c.employee_count_range->>'start')::int, 0) <= p_max_size)
  order by s.embedding <=> p_embedding
  limit least(greatest(p_limit, 1), 1200);
end $function$;

CREATE OR REPLACE FUNCTION public.career_company_coflow_v1(p_workspaces uuid[], p_limit integer DEFAULT 30)
 RETURNS TABLE(company_workspace_id uuid, shared integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with seeds as (
    select w.company_db_id from company_workspace w
    where w.company_workspace_id = any(p_workspaces) and w.company_db_id is not null
  ), people as (
    select distinct e.candid_id from experience_user e join seeds s on s.company_db_id = e.company_id
    limit 3000
  ), moves as (
    select e.company_id, count(distinct e.candid_id) n from experience_user e join people p on p.candid_id = e.candid_id
    where e.company_id not in (select company_db_id from seeds)
    group by e.company_id having count(distinct e.candid_id) >= 3
  )
  -- Shared people relative to company size, so large employers that everyone
  -- passes through do not crowd out companies that are actually alike.
  select w.company_workspace_id, m.n::integer
  from moves m join company_workspace w on w.company_db_id = m.company_id and not coalesce(w.is_internal, false)
  left join company_db c on c.id = m.company_id
  where not (w.company_workspace_id = any(p_workspaces)) and w.private_to_talent_id is null
  order by m.n / sqrt(greatest(coalesce((c.employee_count_range->>'start')::numeric, 50), 1)) desc
  limit least(greatest(p_limit, 1), 200)
$function$;

create or replace function public.role_search_row_eligible(r public.company_roles)
 returns boolean language sql stable set search_path to '' as $function$
  select r.source_type = 'external'
    and coalesce(r.source_provider, '') <> 'user_submitted'
    and not coalesce(r.is_expired, false)
    and r.status is not null
    and r.status not in ('ended', 'expired', 'closed', 'inactive', 'archived')
    and lower(coalesce(r.information->>'testOnly', 'false')) <> 'true'
    and r.title_embedding is not null
    and r.title_embedding_text = r.name
    and r.company_workspace_id is not null
    -- Postings of a company one talent added without a match are not shared.
    and not exists (select 1 from public.company_workspace w
      where w.company_workspace_id = r.company_workspace_id and w.private_to_talent_id is not null)
$function$;

CREATE OR REPLACE FUNCTION public.role_search_fill(p_prefix text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '300s'
AS $function$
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
    and not exists (select 1 from public.company_workspace w where w.company_workspace_id = r.company_workspace_id and w.private_to_talent_id is not null)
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
$function$;

-- A record that becomes shared (merged into a shared one, or matched later) brings
-- its postings into search; one that becomes private takes them out.
create or replace function public.company_workspace_sync_role_search_v1() returns trigger
language plpgsql security definer set search_path to '' as $function$
begin
  if new.private_to_talent_id is null then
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
    where r.company_workspace_id = new.company_workspace_id and public.role_search_row_eligible(r)
    on conflict (role_id) do nothing;
  else
    delete from public.role_search where company_workspace_id = new.company_workspace_id;
  end if;
  return null;
end $function$;
drop trigger if exists company_workspace_sync_role_search on public.company_workspace;
create trigger company_workspace_sync_role_search after update of private_to_talent_id on public.company_workspace
  for each row when (old.private_to_talent_id is distinct from new.private_to_talent_id)
  execute function public.company_workspace_sync_role_search_v1();

revoke all on function public.career_company_domain_key_v1(text), public.career_private_company_v1(jsonb,uuid,boolean),
  public.career_company_for_talent_v1(jsonb,uuid,boolean), public.career_write_company_datum_v2(jsonb,text,text,jsonb,jsonb,uuid,uuid),
  public.company_workspace_sync_role_search_v1() from public, anon, authenticated;
grant execute on function public.career_company_domain_key_v1(text), public.career_private_company_v1(jsonb,uuid,boolean),
  public.career_company_for_talent_v1(jsonb,uuid,boolean), public.career_write_company_datum_v2(jsonb,text,text,jsonb,jsonb,uuid,uuid)
  to service_role;
