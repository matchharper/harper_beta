-- 둘러보기 '기회 더 찾아줘' 카드 제목을 바꾼다 (사용자 12/15).
update public.career_explore_cards
set
  title = '지금 바로 보실만한 곳을 추천해드릴게요',
  translations = jsonb_set(
    translations,
    '{en,title}',
    to_jsonb('I''ll recommend places worth a look right now'::text)
  ),
  updated_at = now()
where id = 'more_opportunities';
