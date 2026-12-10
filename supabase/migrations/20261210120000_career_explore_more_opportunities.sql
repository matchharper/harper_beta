-- 둘러보기 '기회 찾기'에 '기회 더 찾아줘' 카드를 더한다 (사용자 12/10).
-- 입력창 위 '기회 더 찾아줘' 버튼을 없애면서(PR #634), 같은 일을 둘러보기에서 하게 한다. 시작하기는 그 버튼과 같은
-- 메시지(message_type open_position_recommendation_request)를 보내고, 카드도 함께 실어 보낸다
-- (src/components/career/explore/CareerExploreSection.tsx, screen = more_opportunities).
-- 버튼은 최근 7일 124명이 눌러 이 탭에서 가장 많이 쓰일 일이라 맨 위(sort_order 0)에 둔다.

insert into public.career_explore_cards
  (id, category_id, sort_order, icon, title, description, steps, action, request, screen, audience, tags, status, featured_rank, note, translations)
values
  ('more_opportunities', 'find', 0, '🔭', '지금 바로 새 기회를 더 찾아 드릴게요',
   '추천을 다 보셨거나 더 보고 싶을 때 눌러 주세요. 지금까지 알려 주신 경력과 조건으로 바로 다시 찾아요.',
   '["지금까지 알려 주신 경력과 조건으로 다시 찾아요","맞는 곳을 골라 새 기회에 올려 드려요","무엇을 찾았는지 채팅으로 알려 드려요"]',
   'screen', null, 'more_opportunities',
   '새 기회를 다 봤거나 추천을 더 받고 싶은 사람. 입력창 위 ''기회 더 찾아줘'' 버튼을 쓰던 사람', '{}', 'active', null, null,
   '{"en":{"title":"I''ll find more new opportunities right now","description":"Press this when you''ve seen all your recommendations or want more. I search again right away with the experience and preferences you''ve shared.","steps":["I search again with the experience and preferences you''ve shared","I pick the ones that fit and add them to New opportunities","I tell you in the chat what I found"],"audience":"People who''ve seen all their new opportunities or want more recommendations"}}')
on conflict (id) do update set
  category_id = excluded.category_id,
  sort_order = excluded.sort_order,
  icon = excluded.icon,
  title = excluded.title,
  description = excluded.description,
  steps = excluded.steps,
  action = excluded.action,
  request = excluded.request,
  screen = excluded.screen,
  audience = excluded.audience,
  tags = excluded.tags,
  status = excluded.status,
  featured_rank = excluded.featured_rank,
  note = excluded.note,
  translations = excluded.translations,
  updated_at = now();

comment on column public.career_explore_cards.screen is 'action = screen일 때 여는 화면: call · gmail · evaluated · calendar · ai_import · more_opportunities(기회 더 찾아줘 메시지)';
