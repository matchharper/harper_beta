-- 평가 자료 준비(loadEvaluationMaterial, src/lib/career/matching/evaluationInput.ts)가 DB에 보내는 읽기를
-- 임의로 고른 공고 N개와 그 고용주 회사들로 재현해 읽기마다 DB 안에서 걸린 시간과 결과 크기를 잰다.
--
-- 쓰기 없음: pg_temp 함수는 이 연결이 끝나면 사라진다. Supabase SQL editor에 통째로 붙여 실행하면 된다.
--   select * from pg_temp.bench_eval_material(300);          -- 공고 300개, 무작위 seed 0.42
--   select * from pg_temp.bench_eval_material(500, 0.7);     -- 공고 500개, 다른 표본
--   select * from pg_temp.bench_eval_material(300, 0.42, '<talent uuid>');  -- 특정 사용자의 차단·이력으로
--
-- 앱은 읽기를 묶음(part)으로 나눠 동시에 보낸다. 여기서는 한 연결에서 차례로 돈다.
-- 그래서 각 줄은 그 읽기의 DB 안 비용이고, 앱의 벽시계 시간은 대략
-- company_rows + max(나머지 읽기의 가장 느린 묶음) + 네트워크 왕복이다.
-- 같은 seed로 두 번 돌리면 첫 번째는 캐시가 식은 값, 두 번째는 데워진 값이다.

create or replace function pg_temp.bench_eval_material(n int default 300, seed float default 0.42, p_user uuid default null)
returns table(step text, calls int, items int, total_ms numeric, slowest_call_ms numeric, out_kb numeric)
language plpgsql as $$
declare
  uid uuid;
  roles uuid[]; employers uuid[]; comps uuid[]; research uuid[]; lead_ws uuid[];
  part uuid[]; j jsonb; t0 timestamptz; ms numeric; i int;
  acc_ms numeric; acc_max numeric; acc_kb numeric; acc_calls int;
begin
  perform setseed(seed);
  uid := coalesce(p_user, (select talent_id from external_recommendation_runs order by created_at desc limit 1));

  -- 검색 결과처럼: 한국의 만료되지 않은 외부 공고 중 무작위 N개.
  select array_agg(role_id) into roles from (
    select r.role_id from company_roles r
    where r.source_type='external' and r.country_code='KR'
      and coalesce(r.source_provider,'') <> 'user_submitted'
      and not coalesce(r.is_expired,false) and (r.expires_at is null or r.expires_at > now())
      and r.status not in ('expired','closed','inactive','archived','ended')
    order by random() limit n) s;
  select array_agg(distinct r.company_workspace_id) into employers from company_roles r where r.role_id = any(roles);
  -- kinds에 companies가 있으면 검색 결과의 고용주가 회사 후보가 된다(최대 N).
  comps := employers[1:n];
  research := array(select distinct x from unnest(comps || employers) x);

  -- 1. company_rows: 다른 읽기가 모두 이것을 기다린다(직렬).
  t0 := clock_timestamp();
  select coalesce(jsonb_agg(t),'[]') into j from (
    SELECT cw.company_workspace_id::text, cw.company_name, cw.company_description, cw.test_score AS company_test_score,
      cd.name AS company_db_name, cd.description AS company_db_description, cd.short_description AS company_db_short_description,
      cd.location AS company_db_location, cd.founded_year AS company_db_founded_year, cd.employee_count_range AS company_db_employee_count_range,
      (SELECT count(*) FROM company_roles r WHERE r.company_workspace_id=cw.company_workspace_id AND r.source_type='external'
        AND NOT (COALESCE(r.is_expired,false) OR (r.expires_at IS NOT NULL AND r.expires_at <= now())
          OR COALESCE(r.status IN ('expired','closed','inactive','archived','ended'),false))
        AND lower(coalesce(r.information->>'testOnly','false'))<>'true')::int AS open_role_count
    FROM company_workspace cw LEFT JOIN company_db cd ON cd.id=cw.company_db_id
    WHERE cw.company_workspace_id = ANY(comps)
      AND NOT COALESCE(cw.is_internal,false)
      AND NOT career_company_blocked_v1(uid, cw.company_workspace_id)) t;
  ms := extract(epoch from clock_timestamp()-t0)*1000;
  step:='1 company_rows (직렬, 먼저)'; calls:=1; items:=cardinality(comps); total_ms:=round(ms); slowest_call_ms:=round(ms);
  out_kb:=round(octet_length(j::text)/1024.0,1); return next;

  -- 2. role_employers: readRoleCompanyList → career_read_public_company_targets_v1, 100개씩(plpgsql 한 건씩 루프).
  acc_ms:=0; acc_max:=0; acc_kb:=0; acc_calls:=0;
  for i in 0..(cardinality(roles)-1)/100 loop
    part := roles[i*100+1:i*100+100];
    t0 := clock_timestamp();
    j := career_read_public_company_targets_v1(uid, (select jsonb_agg(jsonb_build_object('kind','role','id',x::text)) from unnest(part) x));
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    acc_ms:=acc_ms+ms; acc_max:=greatest(acc_max,ms); acc_kb:=acc_kb+octet_length(j::text)/1024.0; acc_calls:=acc_calls+1;
  end loop;
  step:='2 role_employers (100개씩)'; calls:=acc_calls; items:=cardinality(roles); total_ms:=round(acc_ms); slowest_call_ms:=round(acc_max);
  out_kb:=round(acc_kb,1); return next;

  -- 3. saved_research: career_read_company_datas_v2(국민연금 표), 25곳씩. 개요·연봉이 같이 쓴다.
  acc_ms:=0; acc_max:=0; acc_kb:=0; acc_calls:=0;
  for i in 0..(cardinality(research)-1)/25 loop
    part := research[i*25+1:i*25+25];
    t0 := clock_timestamp();
    j := career_read_company_datas_v2(part, array['국민연금 가입 현황'], 0, 50);
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    acc_ms:=acc_ms+ms; acc_max:=greatest(acc_max,ms); acc_kb:=acc_kb+octet_length(j::text)/1024.0; acc_calls:=acc_calls+1;
  end loop;
  step:='3 saved_research (25곳씩)'; calls:=acc_calls; items:=cardinality(research); total_ms:=round(acc_ms); slowest_call_ms:=round(acc_max);
  out_kb:=round(acc_kb,1); return next;

  -- 4. company_facts: career_company_facts_v1, 40곳씩(회사 후보만).
  acc_ms:=0; acc_max:=0; acc_kb:=0; acc_calls:=0;
  for i in 0..(cardinality(comps)-1)/40 loop
    part := comps[i*40+1:i*40+40];
    t0 := clock_timestamp();
    select coalesce(jsonb_agg(f),'[]') into j from career_company_facts_v1(part, null, null) f;
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    acc_ms:=acc_ms+ms; acc_max:=greatest(acc_max,ms); acc_kb:=acc_kb+octet_length(j::text)/1024.0; acc_calls:=acc_calls+1;
  end loop;
  step:='4 company_facts (40곳씩)'; calls:=acc_calls; items:=cardinality(comps); total_ms:=round(acc_ms); slowest_call_ms:=round(acc_max);
  out_kb:=round(acc_kb,1); return next;

  -- 5. leadership: attachCompanyContextToCards의 리더 읽기, 설립 11년 이내·직원 201명 이하 회사만, 한 번에.
  select array_agg(w.company_workspace_id) into lead_ws
  from company_workspace w join company_db c on c.id=w.company_db_id
  where w.company_workspace_id = any(research) and c.founded_year >= extract(year from now())::int - 11
    and coalesce((c.employee_count_range->>'end')::numeric,0) between 1 and 201;
  t0 := clock_timestamp();
  select coalesce(jsonb_agg(t),'[]') into j from (
    WITH target_company AS MATERIALIZED (
      SELECT workspace.company_workspace_id, COALESCE(workspace.company_name, company_db.name) AS company_name, workspace.company_db_id
      FROM company_workspace workspace LEFT JOIN company_db company_db ON company_db.id = workspace.company_db_id
      WHERE workspace.company_workspace_id = ANY(coalesce(lead_ws,'{}')) AND workspace.company_db_id IS NOT NULL
    ), leaders AS MATERIALIZED (
      SELECT DISTINCT ON (target.company_workspace_id, experience.candid_id)
        target.company_workspace_id, target.company_name, target.company_db_id, experience.candid_id,
        CASE WHEN experience.role ~* 'chief[[:space:]]+executive[[:space:]]+officer|(^|[^[:alpha:]])ceo([^[:alpha:]]|$)' THEN 1
             WHEN experience.role ~* 'chief[[:space:]]+technology[[:space:]]+officer|(^|[^[:alpha:]])cto([^[:alpha:]]|$)' THEN 2
             WHEN experience.role ~* 'chief[[:space:]]+operating[[:space:]]+officer|(^|[^[:alpha:]])coo([^[:alpha:]]|$)' THEN 3 ELSE 4 END AS role_priority,
        experience.start_date AS target_start_date,
        (experience.end_date IS NULL OR experience.end_date >= CURRENT_DATE) AS is_current_at_company
      FROM target_company target JOIN experience_user experience ON experience.company_id = target.company_db_id
      WHERE experience.candid_id IS NOT NULL AND experience.role IS NOT NULL
        AND (experience.role ~* 'chief[[:space:]]+executive[[:space:]]+officer|(^|[^[:alpha:]])ceo([^[:alpha:]]|$)'
          OR experience.role ~* 'chief[[:space:]]+technology[[:space:]]+officer|(^|[^[:alpha:]])cto([^[:alpha:]]|$)'
          OR experience.role ~* 'chief[[:space:]]+operating[[:space:]]+officer|(^|[^[:alpha:]])coo([^[:alpha:]]|$)'
          OR experience.role ~* '(^|[^[:alpha:]])(co[-[:space:]]*)?founders?([^[:alpha:]]|$)')
        AND (experience.end_date IS NULL OR experience.end_date >= CURRENT_DATE
          OR experience.role ~* '(^|[^[:alpha:]])(co[-[:space:]]*)?founders?([^[:alpha:]]|$)')
      ORDER BY target.company_workspace_id, experience.candid_id, role_priority,
        (experience.end_date IS NULL OR experience.end_date >= CURRENT_DATE) DESC, experience.start_date DESC NULLS LAST
    ), ranked AS (
      SELECT leaders.company_workspace_id, leaders.company_name, leaders.role_priority, candid.name,
        COALESCE(prev.previous_companies, ARRAY[]::text[]) AS previous_companies, COALESCE(education.education,'[]'::jsonb) AS education,
        ROW_NUMBER() OVER (PARTITION BY leaders.company_workspace_id ORDER BY leaders.role_priority, leaders.is_current_at_company DESC, candid.name NULLS LAST) AS company_rank
      FROM leaders JOIN candid candid ON candid.id = leaders.candid_id
      LEFT JOIN LATERAL (
        SELECT array_agg(previous.company_name ORDER BY previous.last_start_date DESC NULLS LAST) AS previous_companies
        FROM (SELECT company_db.id, min(company_db.name) AS company_name, max(experience.start_date) AS last_start_date
          FROM experience_user experience JOIN company_db company_db ON company_db.id = experience.company_id
          WHERE experience.candid_id = leaders.candid_id AND experience.company_id IS DISTINCT FROM leaders.company_db_id
            AND company_db.name IS NOT NULL AND btrim(company_db.name) <> ''
            AND (leaders.target_start_date IS NULL OR experience.start_date IS NULL
              OR experience.start_date < leaders.target_start_date OR experience.end_date <= leaders.target_start_date)
          GROUP BY company_db.id ORDER BY max(experience.start_date) DESC NULLS LAST LIMIT 3) previous
      ) prev ON TRUE
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('school', edu.school, 'degree', edu.degree)
          ORDER BY edu.end_date DESC NULLS LAST, edu.start_date DESC NULLS LAST) AS education
        FROM edu_user edu WHERE edu.candid_id = leaders.candid_id AND (edu.school IS NOT NULL OR edu.degree IS NOT NULL)
      ) education ON TRUE
      WHERE candid.name IS NOT NULL AND btrim(candid.name) <> ''
    )
    SELECT * FROM ranked WHERE company_rank <= 3) t;
  ms := extract(epoch from clock_timestamp()-t0)*1000;
  step:='5 leadership (한 번에)'; calls:=1; items:=coalesce(cardinality(lead_ws),0); total_ms:=round(ms); slowest_call_ms:=round(ms);
  out_kb:=round(octet_length(j::text)/1024.0,1); return next;

  -- 6. linkedin_sizes: company_db의 LinkedIn 정보, 175곳씩.
  acc_ms:=0; acc_max:=0; acc_kb:=0; acc_calls:=0;
  for i in 0..(cardinality(research)-1)/175 loop
    part := research[i*175+1:i*175+175];
    t0 := clock_timestamp();
    select coalesce(jsonb_agg(t),'[]') into j from (
      SELECT cw.company_workspace_id::text AS company_workspace_id,
        cd.harvestapi_information->'employeeCount' AS employees, cd.employee_count_range AS size_range,
        (SELECT jsonb_agg(stat) FROM (
          SELECT stat FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cd.harvestapi_information->'peopleStats')='array'
            THEN cd.harvestapi_information->'peopleStats' END) WITH ORDINALITY listed(stat, position)
          WHERE stat->>'statTitle'='School' ORDER BY position LIMIT 1) school) AS people,
        cd.last_harvestapi_updated_at
      FROM company_workspace cw JOIN company_db cd ON cd.id=cw.company_db_id
      WHERE cw.company_workspace_id = ANY(part)) t;
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    acc_ms:=acc_ms+ms; acc_max:=greatest(acc_max,ms); acc_kb:=acc_kb+octet_length(j::text)/1024.0; acc_calls:=acc_calls+1;
  end loop;
  step:='6 linkedin_sizes (175곳씩)'; calls:=acc_calls; items:=cardinality(research); total_ms:=round(acc_ms); slowest_call_ms:=round(acc_max);
  out_kb:=round(acc_kb,1); return next;

  -- 7. funding: company_data, 100곳씩.
  acc_ms:=0; acc_max:=0; acc_kb:=0; acc_calls:=0;
  for i in 0..(cardinality(research)-1)/100 loop
    part := research[i*100+1:i*100+100];
    t0 := clock_timestamp();
    select coalesce(jsonb_agg(t),'[]') into j from (
      select company_workspace_id,total_funding_raised,last_funding_stage,last_funding_round_description,main_investors,confidence,searched_at,updated_at
      from company_data where company_workspace_id = any(part) and confidence >= 70 order by updated_at desc) t;
    ms := extract(epoch from clock_timestamp()-t0)*1000;
    acc_ms:=acc_ms+ms; acc_max:=greatest(acc_max,ms); acc_kb:=acc_kb+octet_length(j::text)/1024.0; acc_calls:=acc_calls+1;
  end loop;
  step:='7 funding (100곳씩)'; calls:=acc_calls; items:=cardinality(research); total_ms:=round(acc_ms); slowest_call_ms:=round(acc_max);
  out_kb:=round(acc_kb,1); return next;

  -- 8. personal: 이 사용자의 Memory·노트·반응 + 반응한 공고 이름. 앱은 앞의 셋을 동시에, 뒤를 100개씩 보낸다.
  t0 := clock_timestamp();
  select jsonb_build_array(
    (select coalesce(jsonb_agg(t),'[]') from (select ref,content,updated_at,company_workspace_id from talent_contexts
      where talent_id=uid and collection='memory' and deleted_at is null and company_workspace_id = any(research)) t),
    (select coalesce(jsonb_agg(t),'[]') from (select id,kind,title,updated_at,company_workspace_id from talent_notes
      where talent_id=uid and company_workspace_id = any(research) order by updated_at desc) t),
    (select coalesce(jsonb_agg(t),'[]') from (select o.role_id,o.company_workspace_id,o.feedback,r.name,r.company_workspace_id role_company
      from talent_opportunity_recommendation o left join company_roles r on r.role_id=o.role_id
      where o.talent_id=uid and o.feedback is not null) t)) into j;
  ms := extract(epoch from clock_timestamp()-t0)*1000;
  step:='8 personal'; calls:=4; items:=cardinality(research); total_ms:=round(ms); slowest_call_ms:=null;
  out_kb:=round(octet_length(j::text)/1024.0,1); return next;
end $$;

select * from pg_temp.bench_eval_material(300);
