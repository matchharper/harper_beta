-- 평가 자료 준비의 무거운 읽기 세 가지를 고치기 전과 후로 같은 표본에서 잰다. 쓰기 없음(pg_temp).
--   select * from pg_temp.bench_compare(300);         -- 공고 300개, seed 0.42
--   select * from pg_temp.bench_compare(500, 0.7);
-- 캐시 영향을 줄이려고 전·후를 번갈아 두 바퀴 돈다(round 1, 2). 비교는 round 2가 공정하다.
--
-- 1 company_facts: 지금 함수 vs 직전 회사(cameFrom)·리더 부분을 뺀 함수
-- 2 company_rows : 열린 공고 수 조건에서 testOnly·status를 뺀 것
-- 3 saved_research: 지금 RPC(25곳씩)를 구성 부분별로 나눠 잰다. 국민연금 표만 읽는 경우도 잰다.

-- 1의 "후": career_company_facts_v1에서 prior(cameFrom)·leaders·reach를 뺀 것. 나머지는 그대로.
create or replace function pg_temp.facts_new(p_workspaces uuid[])
returns table(company_workspace_id uuid, facts jsonb) language sql stable set search_path to 'public','pg_temp' as $$
  with ws as (
    select w.company_workspace_id, w.company_db_id, w.career_url from company_workspace w
    where w.company_workspace_id = any(p_workspaces) and not coalesce(w.is_internal, false))
  select ws.company_workspace_id, jsonb_strip_nulls(jsonb_build_object(
    'profile', (select jsonb_strip_nulls(jsonb_build_object('size', c.employee_count_range, 'founded', c.founded_year, 'location', c.location))
                from company_db c where c.id = ws.company_db_id),
    'team', case when team.staff > 0 or team.left_12m > 0 then jsonb_build_object(
      'asOf', snap.d, 'staff', team.staff, 'joined12m', team.joined_12m, 'left12m', team.left_12m) end,
    'hiring', jsonb_build_object('openRoles', hiring.open_roles, 'latestPosting', hiring.latest,
      'relatedTitles', hiring.titles, 'careersUrl', ws.career_url)))
  from ws
  left join lateral (select max(e.created_at)::date d from experience_user e where e.company_id = ws.company_db_id) snap on true
  left join lateral (
    select count(distinct e.candid_id) filter (where e.end_date is null) staff,
      count(distinct e.candid_id) filter (where e.start_date >= snap.d - 365) joined_12m,
      count(distinct e.candid_id) filter (where e.end_date >= snap.d - 365) left_12m
    from experience_user e where e.company_id = ws.company_db_id) team on true
  left join lateral (
    select count(*) open_roles, max(coalesce(r.posted_at, r.created_at))::date latest,
      (select jsonb_agg(t.name) from (
         select r2.name from company_roles r2
         where r2.company_workspace_id = ws.company_workspace_id and r2.source_type = 'external'
           and coalesce(r2.source_provider, '') <> 'user_submitted' and not coalesce(r2.is_expired, false)
           and (r2.expires_at is null or r2.expires_at > now())
           and r2.status not in ('expired','closed','inactive','archived','ended')
           and lower(coalesce(r2.information->>'testOnly', 'false')) <> 'true'
         order by coalesce(r2.posted_at, r2.created_at) desc nulls last limit 3) t) titles
    from company_roles r
    where r.company_workspace_id = ws.company_workspace_id and r.source_type = 'external'
      and coalesce(r.source_provider, '') <> 'user_submitted' and not coalesce(r.is_expired, false)
      and (r.expires_at is null or r.expires_at > now())
      and r.status not in ('expired','closed','inactive','archived','ended')
      and lower(coalesce(r.information->>'testOnly', 'false')) <> 'true') hiring on true
$$;

create or replace function pg_temp.bench_compare(n int default 300, seed float default 0.42, p_user uuid default null)
returns table(round int, step text, calls int, total_ms numeric, slowest_call_ms numeric, out_kb numeric)
language plpgsql as $$
declare
  uid uuid; roles uuid[]; employers uuid[]; research uuid[]; part uuid[]; j jsonb; t0 timestamptz; ms numeric;
  i int; r int; v int; acc_ms numeric; acc_max numeric; acc_kb numeric; acc_calls int;
begin
  perform setseed(seed);
  uid := coalesce(p_user, (select talent_id from external_recommendation_runs order by created_at desc limit 1));
  select array_agg(role_id) into roles from (
    select x.role_id from company_roles x
    where x.source_type='external' and x.country_code='KR' and coalesce(x.source_provider,'') <> 'user_submitted'
      and not coalesce(x.is_expired,false) and (x.expires_at is null or x.expires_at > now())
      and x.status not in ('expired','closed','inactive','archived','ended')
    order by random() limit n) s;
  select array_agg(distinct x.company_workspace_id) into employers from company_roles x where x.role_id = any(roles);
  research := employers;

  for r in 1..2 loop
    -- 1 company_facts, 40곳씩: v=0 지금, v=1 후
    for v in 0..1 loop
      acc_ms:=0; acc_max:=0; acc_kb:=0; acc_calls:=0;
      for i in 0..(cardinality(research)-1)/40 loop
        part := research[i*40+1:i*40+40];
        t0 := clock_timestamp();
        if v=0 then select coalesce(jsonb_agg(f),'[]') into j from career_company_facts_v1(part, null, null) f;
        else select coalesce(jsonb_agg(f),'[]') into j from pg_temp.facts_new(part) f; end if;
        ms := extract(epoch from clock_timestamp()-t0)*1000;
        acc_ms:=acc_ms+ms; acc_max:=greatest(acc_max,ms); acc_kb:=acc_kb+octet_length(j::text)/1024.0; acc_calls:=acc_calls+1;
      end loop;
      round:=r; step:=case v when 0 then '1 facts 지금' else '1 facts cameFrom·리더 뺌' end; calls:=acc_calls;
      total_ms:=round(acc_ms); slowest_call_ms:=round(acc_max); out_kb:=round(acc_kb,1); return next;
    end loop;

    -- 2 company_rows, 한 번에: v=0 지금, v=1 testOnly·status 뺌
    for v in 0..1 loop
      t0 := clock_timestamp();
      select coalesce(jsonb_agg(t),'[]') into j from (
        SELECT cw.company_workspace_id::text, cw.company_name, cw.company_description, cw.test_score,
          cd.name, cd.description, cd.short_description, cd.location, cd.founded_year, cd.employee_count_range,
          (SELECT count(*) FROM company_roles x WHERE x.company_workspace_id=cw.company_workspace_id AND x.source_type='external'
            AND NOT (COALESCE(x.is_expired,false) OR (x.expires_at IS NOT NULL AND x.expires_at <= now())
              OR (v=0 AND COALESCE(x.status IN ('expired','closed','inactive','archived','ended'),false)))
            AND (v=1 OR lower(coalesce(x.information->>'testOnly','false'))<>'true'))::int AS open_role_count
        FROM company_workspace cw LEFT JOIN company_db cd ON cd.id=cw.company_db_id
        WHERE cw.company_workspace_id = ANY(research) AND NOT COALESCE(cw.is_internal,false)
          AND NOT career_company_blocked_v1(uid, cw.company_workspace_id)) t;
      ms := extract(epoch from clock_timestamp()-t0)*1000;
      round:=r; step:=case v when 0 then '2 rows 지금' else '2 rows testOnly·status 뺌' end; calls:=1;
      total_ms:=round(ms); slowest_call_ms:=round(ms); out_kb:=round(octet_length(j::text)/1024.0,1); return next;
    end loop;

    -- 3 saved_research: 지금 RPC 25곳씩
    acc_ms:=0; acc_max:=0; acc_kb:=0; acc_calls:=0;
    for i in 0..(cardinality(research)-1)/25 loop
      part := research[i*25+1:i*25+25];
      t0 := clock_timestamp();
      j := career_read_company_datas_v2(part, array['국민연금 가입 현황'], 0, 50);
      ms := extract(epoch from clock_timestamp()-t0)*1000;
      acc_ms:=acc_ms+ms; acc_max:=greatest(acc_max,ms); acc_kb:=acc_kb+octet_length(j::text)/1024.0; acc_calls:=acc_calls+1;
    end loop;
    round:=r; step:='3 saved 지금(개요+출처+라벨+연금)'; calls:=acc_calls; total_ms:=round(acc_ms); slowest_call_ms:=round(acc_max);
    out_kb:=round(acc_kb,1); return next;

    -- 3a 개요 본문만(출처 없이)
    t0 := clock_timestamp();
    select coalesce(jsonb_agg(jsonb_build_object('content',s.content,'checkedAt',s.checked_at)),'[]') into j
    from unnest(research) g(wid) cross join lateral (select career_company_home_v1(g.wid) h) c
    join company_datas s on s.company_workspace_id=c.h and s.label='summary';
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    round:=r; step:='3a 개요 본문만'; calls:=1; total_ms:=round(ms); slowest_call_ms:=round(ms); out_kb:=round(octet_length(j::text)/1024.0,1); return next;

    -- 3b 개요의 출처 목록(관찰·문서 join)
    t0 := clock_timestamp();
    select coalesce(jsonb_agg(career_company_datum_json_v1(s)->'sources'),'[]') into j
    from unnest(research) g(wid) cross join lateral (select career_company_home_v1(g.wid) h) c
    join company_datas s on s.company_workspace_id=c.h and s.label='summary';
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    round:=r; step:='3b 개요+출처 목록'; calls:=1; total_ms:=round(ms); slowest_call_ms:=round(ms); out_kb:=round(octet_length(j::text)/1024.0,1); return next;

    -- 3c 국민연금 표만
    t0 := clock_timestamp();
    select coalesce(jsonb_agg(jsonb_build_object('id',g.wid,'content',d.content)),'[]') into j
    from unnest(research) g(wid) cross join lateral (select career_company_home_v1(g.wid) h) c
    join company_datas d on d.company_workspace_id=c.h and d.label='국민연금 가입 현황';
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    round:=r; step:='3c 국민연금 표만'; calls:=1; total_ms:=round(ms); slowest_call_ms:=round(ms); out_kb:=round(octet_length(j::text)/1024.0,1); return next;
  end loop;
end $$;

select * from pg_temp.bench_compare(300);
