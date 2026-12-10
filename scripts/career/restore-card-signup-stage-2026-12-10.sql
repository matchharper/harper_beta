-- /jobs 공고 카드에서 Google로 계정만 만들고 자료 없이 떠난 사람의 대화를 가입 단계('profile')로 돌리기 (한 번, 2026-12-10)
--
-- 왜: 카드에서 Google로 만든 계정은 로그인 콜백의 bootstrap으로 계정·예약·첫 가입 기록이 생기지만 대화가 없다. 그래서 첫 기본
-- 실행이 ensureEmailConversation으로 대화를 'chat' 단계로 만들었고, 그 뒤로 가입 상태 API·카드의 회원 확인·isSignupUnfinished·
-- Harper의 signupFinished가 모두 이 사람을 가입을 마친 사람으로 읽는다. /career는 가입 화면(그 공고의 카드) 대신 채팅으로 열리고,
-- 카드는 가입 칸 대신 회원 카드를 보이고, 남은 기본 실행은 고정 미완료 메일 대신 Harper가 쓴 일반 메일을 보낸다.
-- 웹 수정(src/lib/email/runtime/store.ts ensureEmailConversation: 가입을 마치지 않았으면 'profile')은 새로 만드는 대화만 고친다.
-- 이미 'chat'으로 만들어진 대화는 이 스크립트로 고친다.
--
-- 대상: 첫 가입 기록(logs career_signup_completed의 가장 이른 줄)의 landingPath가 /jobs/<slug> 공고 페이지(/jobs/invite 제외)이고,
--       가입 완료 표시(talent_setting.is_onboarding_done)가 없고, 본인이 쓴 메시지(talent_messages role 'user')가 하나도 없고,
--       대화가 하나뿐이며 그 대화의 단계가 'chat'인 계정.
--       2026-12-10 KST 읽기 전용 확인: 5개(12/01~12/09 가입, 모두 Google). 웹 수정이 배포되기 전에 첫 기본 실행이 돈 새 카드
--       계정이 있으면 더 나온다. 같은 이유로 그들도 대상이다.
-- 처리: 그 대화의 stage만 'profile'로 바꾼다. 웹 수정이 새 대화를 만들 때 쓰는 값과 같다(그 insert는 user_id와 stage만 쓴다).
--       예약·메시지·메일 기록·다른 칼럼은 건드리지 않는다.
-- 다시 돌리면: 'chat'인 대화만 고치므로 아무것도 바뀌지 않는다.
-- 되돌리기: 미리 보기에 나온 conversation_id의 stage를 'chat'으로 되돌린다(미리 보기 결과를 남겨 둔다).
-- 언제: 웹(ensureEmailConversation 수정과 /jobs 판 미완료 메일)을 배포한 뒤. 배포 전에 돌렸으면 배포 뒤에 한 번 더 돌린다
--       (그사이 첫 기본 실행이 'chat'으로 만든 새 대화가 잡힌다). 12/12 03:21 KST에 두 번째 기본 실행이 예정된 사람이 있다:
--       그 전에 돌려야 그 실행이 Harper의 일반 메일 대신 /jobs 판 [2/2]를 보낸다.
-- 실행: Supabase SQL 편집기에서 1) 미리 보기를 먼저 돌려 줄 수(예상 5)를 보고, 2) 블록을 한 번에 실행한다.

-- 1) 미리 보기 (쓰기 없음). 예상: 5줄 (2026-12-10 기준)
with first_signup as (
  select distinct on (l.user_id) l.user_id, l.created_at as signed_up_at, l.meta_data->>'landingPath' as landing_path
  from public.logs l
  where l.type = 'career_signup_completed' and l.user_id is not null
  order by l.user_id, l.created_at
)
select c.id as conversation_id, c.user_id, f.signed_up_at, c.created_at as conversation_created_at,
       split_part(f.landing_path, '?', 1) as landing_page
from first_signup f
join public.talent_conversations c on c.user_id = f.user_id
where f.landing_path ~ '^/jobs/' and f.landing_path !~ '^/jobs/invite'
  and c.stage = 'chat'
  and not exists (select 1 from public.talent_setting s where s.user_id = f.user_id and s.is_onboarding_done is true)
  and not exists (select 1 from public.talent_messages m where m.user_id = f.user_id and m.role = 'user')
  and (select count(*) from public.talent_conversations c2 where c2.user_id = f.user_id) = 1
order by f.signed_up_at;

-- 2) 가입 단계로 돌리기
begin;

do $$
declare ids uuid[];
begin
  with first_signup as (
    select distinct on (l.user_id) l.user_id, l.meta_data->>'landingPath' as landing_path
    from public.logs l
    where l.type = 'career_signup_completed' and l.user_id is not null
    order by l.user_id, l.created_at
  )
  select coalesce(array_agg(c.id), '{}') into ids
  from first_signup f
  join public.talent_conversations c on c.user_id = f.user_id
  where f.landing_path ~ '^/jobs/' and f.landing_path !~ '^/jobs/invite'
    and c.stage = 'chat'
    and not exists (select 1 from public.talent_setting s where s.user_id = f.user_id and s.is_onboarding_done is true)
    and not exists (select 1 from public.talent_messages m where m.user_id = f.user_id and m.role = 'user')
    and (select count(*) from public.talent_conversations c2 where c2.user_id = f.user_id) = 1;
  raise notice 'conversations moved back to the signup stage: %', cardinality(ids);
  -- About 5 were expected on 2026-12-10, a few more if new card accounts had their first run before the web fix.
  -- Many more means the criteria caught something else.
  if cardinality(ids) > 20 then
    raise exception 'expected about 5 conversations, found %; nothing was changed', cardinality(ids);
  end if;
  update public.talent_conversations set stage = 'profile' where id = any(ids) and stage = 'chat';
end $$;

commit;
