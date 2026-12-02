-- GTM #5: '맞는 공고 없음'으로 끝난 LinkedIn 구직 글·정리해고 사람을 새 규칙으로 다시 고르기 (Shaun 12/2 결정, 배포 뒤에만)
--
-- 왜: 11/30~12/2 LinkedIn 글 작성자 172명 중 97명이 '맞는 공고 없음'이었고, 그중 89명은 채점이 '잘 맞음'을 하나도
-- 주지 않아서였다(77명은 '애매'가 있었고, 애매 이유 265개 중 232개가 "정보가 없다"). 75명은 위치가 비어 있었다.
-- 이번 배포(gtm/linkedin-posts-volume)로 (1) 고르기 전에 LinkedIn 프로필을 읽고 (2) 위치가 없으면 판정이 추론하고
-- (3) '잘 맞음'이 없으면 정보 부족 '애매' 공고로 메일을 쓴다. 이 사람들을 같은 규칙으로 한 번 더 고른다.
--
-- 12/2 14:45 KST에 이미 '맞는 공고 없음' 일반 사람 852명(LinkedIn 구직 글 296, 정리해고 62 포함)을 옛 규칙으로 다시 돌렸다
-- (rollout-history #527 → #529). 그중 이 배포 전에 다시 no_fit이 된 사람도 여기서 한 번 더 고른다(미리 보기의
-- already_retried_today). 아직 found로 기다리는 사람은 건드리지 않는다: 배포 뒤 새 규칙으로 처리된다.
--
-- 대상: status no_fit, source linkedin, method signal_post 또는 layoff_company, intent job, 돕는 쪽 아님,
--       신호 30일 안(그보다 오래되면 어차피 stale_signal로 빠진다), 테스트 아님.
-- 빼는 것: 구직 표시 프로필(open_to_work_profile, 12/1에 끔), 지원자 파일·구매 DB(다른 규칙), HN·GitHub.
-- 처리: status no_fit → found, attempts 0, retry_at 비움, 타임라인에 한 줄. 속한 run은 queued로 (12/2 78명과 같은 방식).
--       공고 고르기(약 $0.05~0.15/명)와 프로필 읽기($0.001/명)가 다시 들고, 하루 비용 한도 안에서 처리된다.
-- 되돌리기: 되돌릴 것이 없다(다시 맞는 공고가 없으면 no_fit으로 돌아간다).
--
-- 실행: Supabase SQL 편집기에서 1) 미리 보기를 먼저 돌려 숫자를 보고, 2) 블록을 한 번에 실행한다.

-- 1) 미리 보기 (쓰기 없음)
select method, count(*) as people,
       count(*) filter (where location is null or btrim(location) = '') as without_location,
       count(*) filter (where events::text like '%다시 처리 (12/2 Shaun 승인)%') as already_retried_today,
       min(signal_at) as oldest_signal, max(signal_at) as newest_signal
from public.gtm_agent_people
where status = 'no_fit' and source = 'linkedin' and method in ('signal_post', 'layoff_company')
  and coalesce(intent, 'job') = 'job' and giver_kind is null and not is_test
  and signal_at > now() - interval '30 days'
group by method order by method;

-- 2) 다시 넣기
begin;

with picked as (
  select id, run_id from public.gtm_agent_people
  where status = 'no_fit' and source = 'linkedin' and method in ('signal_post', 'layoff_company')
    and coalesce(intent, 'job') = 'job' and giver_kind is null and not is_test
    and signal_at > now() - interval '30 days'
), moved as (
  update public.gtm_agent_people p
  set status = 'found', attempts = 0, retry_at = null, updated_at = now(),
      events = p.events || jsonb_build_array(jsonb_build_object(
        'at', to_jsonb(now()), 'kind', 'note', 'by', 'Shaun',
        'note', '프로필 먼저 읽기·위치 추론·정보 부족 애매 규칙으로 공고 다시 고르기 (12/2 Shaun 결정)'))
  from picked
  where p.id = picked.id
  returning p.id, p.run_id
)
update public.gtm_agent_runs r
set status = 'queued'
where r.id in (select distinct run_id from moved where run_id is not null) and r.status = 'done';

-- 넣은 사람 수와 다시 연 run 수 (같은 트랜잭션 안에서 확인)
select count(*) as requeued from public.gtm_agent_people
where status = 'found' and events @> '[{"note": "프로필 먼저 읽기·위치 추론·정보 부족 애매 규칙으로 공고 다시 고르기 (12/2 Shaun 결정)"}]';

commit;
