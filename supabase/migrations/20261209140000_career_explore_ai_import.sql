-- 다른 AI의 정보 옮기기 (chatgpt) was a reply card: it opened an empty composer and never showed the prompt it
-- promised. It now opens its own screen (src/components/career/explore/ExploreAiImportModal.tsx): the prompt to copy,
-- links to ChatGPT, Claude and Gemini, and a box whose answer goes to Harper as the person's message.
update public.career_explore_cards
set action = 'screen', screen = 'ai_import', updated_at = now()
where id = 'chatgpt';

comment on column public.career_explore_cards.screen is 'action = screen일 때 여는 화면: call · gmail · evaluated · calendar · ai_import';

-- The last step promised to show the summary first and remember only what was confirmed, so Harper saved nothing and
-- asked about every point. Submitting now means remembering: Harper keeps what it learns and asks only where the
-- answer disagrees with what it already knows.
update public.career_explore_cards
set steps = jsonb_set(steps, '{2}', to_jsonb('정리해서 기억하고, 무엇을 남겼는지 보여 드려요'::text)),
    translations = jsonb_set(translations, '{en,steps,2}', to_jsonb('I organize it, remember it, and show you what I kept'::text)),
    updated_at = now()
where id = 'chatgpt';
