-- AI 헤드헌터의 조사자가 Harper 사람 데이터를 읽는 DB 역할.
--
-- 조사자(headhunter/src/worlds.ts researchInDirectory)는 모델이 직접 쓴 SQL을 query_people_db로 돌린다. 실행기는
-- 읽기 전용 트랜잭션과 실행 계획 검사(허용 표, email 열·행 전체 참조 거절)로 막지만, 그것은 코드의 벽이라 우회될 수
-- 있다. 이 역할은 DB가 막는 두 번째 벽이다: 아래 여섯 표의 적힌 열만 SELECT할 수 있고, 연락처(candid.email)와
-- 다른 표는 읽지 못한다.
--
-- 로그인 사용자는 migration에 비밀번호를 둘 수 없어 운영자가 따로 만든다(docs/headhunter-harness-ko.md "운영 적용"):
--   create role headhunter_research_login login password '...' in role headhunter_researcher;
-- 그 접속 주소를 실행기의 HEADHUNTER_RESEARCH_DATABASE_URL로 준다.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'headhunter_researcher') then
    create role headhunter_researcher nologin;
  end if;
end
$$;

grant usage on schema public to headhunter_researcher;

grant select (
  id, created_at, last_updated_at, name, headline, location, profile_picture, linkedin_url, total_exp_months, bio, links,
  summary, fts, is_linkedin_deprecated, is_duplicated_old, is_selective, is_korean
) on public.candid to headhunter_researcher;

grant select (id, candid_id, company_id, role, description, months, start_date, end_date, created_at)
  on public.experience_user to headhunter_researcher;

grant select (id, school, degree, field, start_date, end_date, url, candid_id, created_at, description)
  on public.edu_user to headhunter_researcher;

grant select (id, created_at, candid_id, title, published_at, link, citation_num)
  on public.publications to headhunter_researcher;

grant select (id, created_at, title, description, issued_by, issued_at, candid_id, type)
  on public.extra_experience to headhunter_researcher;

grant select (
  id, last_updated_at, linkedin_url, name, website_url, description, logo, founded_year, location, funding_url,
  employee_count_range, specialities, related_links, investors, short_description, last_crunchbase_updated_at,
  crunchbase_information, linkedin_company_id, harvestapi_information, last_harvestapi_updated_at, public_context,
  public_facts_revision
) on public.company_db to headhunter_researcher;

-- 여섯 표 모두 RLS가 강제(force)라 이 역할의 읽기 정책이 있어야 행이 보인다.
drop policy if exists headhunter_researcher_select on public.candid;
create policy headhunter_researcher_select on public.candid for select to headhunter_researcher using (true);
drop policy if exists headhunter_researcher_select on public.experience_user;
create policy headhunter_researcher_select on public.experience_user for select to headhunter_researcher using (true);
drop policy if exists headhunter_researcher_select on public.edu_user;
create policy headhunter_researcher_select on public.edu_user for select to headhunter_researcher using (true);
drop policy if exists headhunter_researcher_select on public.publications;
create policy headhunter_researcher_select on public.publications for select to headhunter_researcher using (true);
drop policy if exists headhunter_researcher_select on public.extra_experience;
create policy headhunter_researcher_select on public.extra_experience for select to headhunter_researcher using (true);
drop policy if exists headhunter_researcher_select on public.company_db;
create policy headhunter_researcher_select on public.company_db for select to headhunter_researcher using (true);
