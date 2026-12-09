-- The 모의면접 card no longer offers recorded-video or AI-assessment interview practice: Harper has no way to take a
-- video or stand in for an AI assessment. Its chat and voice practice stay.
update public.career_explore_cards
set description = '실제 면접처럼 묻고, 끝나면 약했던 답을 짚어요.',
    translations = jsonb_set(translations, '{en,description}', to_jsonb('I ask questions like a real interviewer, then point out your weak answers.'::text))
where id = 'mock_interview';
