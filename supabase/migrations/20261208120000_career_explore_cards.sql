-- 둘러보기: Career 홈의 '둘러보기' 카드 목록과 그 카드를 누가 열고·시작하고·보냈는지의 기록.
-- 카드 문구·순서·아이콘은 이 표에서 고친다(코드에 카드 목록이 없다). 기획 정본은 Notion '둘러보기' 문서
-- (https://app.notion.com/p/42f7277d26df8091b332f826f770c50c), 화면은 src/components/career/explore/.
-- 서버(service role)만 읽고 쓴다.

create table if not exists public.career_explore_categories (
  id text primary key,
  label text not null,
  -- Fluent Emoji 3D(@lobehub/fluent-emoji)로 그리는 이모지 한 글자
  icon text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.career_explore_cards (
  id text primary key,
  category_id text references public.career_explore_categories(id) on update cascade,
  title text not null,
  description text,
  -- '이렇게 할게요' 단계(문자열 배열)
  steps jsonb not null default '[]'::jsonb,
  -- 시작하기를 누르면: message = request를 사용자 말로 보냄, reply = 채팅을 열고 Harper가 필요한 것부터 물음,
  -- screen = 이미 있는 화면(screen)을 엶
  action text not null default 'message' check (action in ('message', 'reply', 'screen')),
  request text,
  -- action = screen일 때: call · gmail · evaluated · calendar
  screen text,
  -- 누구에게 유용한지. 하루 한 번 홈 상위 3개를 고를 때 LLM이 사용자 맥락과 함께 읽는다(규칙으로 거르지 않음).
  audience text,
  -- star(★) · personalized(맞춤: 홈에 고를 때 이름을 채움) · scheduled(예약: 시작하면 정기 실행이 남음)
  tags text[] not null default '{}',
  -- active만 화면에 나온다. held = 지금 코드로 약속을 못 지켜 보류, archived = 내림.
  -- 기록이 있는 카드는 지우지 말고 archived로 둔다(career_explore_events가 id를 가리킨다).
  status text not null default 'active',
  -- 추천 탭 순서(1부터). 맥락이 거의 없는 사람의 홈 기본값도 이 순서다.
  featured_rank integer,
  sort_order integer not null default 0,
  icon text,
  -- 운영 메모(화면·LLM에 보이지 않음)
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists career_explore_cards_category_idx
  on public.career_explore_cards (category_id, sort_order);

-- 누가 어떤 카드를 열고(open)·시작하고(start)·실제로 보냈는지(sent, 채팅에 들어간 메시지),
-- 숨겼는지(hide), 그리고 하루 한 번 홈에 고른 3개(picked, card_id 없음, detail.cards)를 남긴다.
create table if not exists public.career_explore_events (
  id bigint generated always as identity primary key,
  talent_id uuid not null references public.talent_users(user_id) on delete cascade,
  card_id text references public.career_explore_cards(id) on update cascade,
  event text not null,
  -- home(홈 상위 3개) · all(전체 보기)
  surface text,
  -- sent: 채팅에 들어간 사용자 메시지(talent_messages.id)
  message_id bigint,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists career_explore_events_talent_idx
  on public.career_explore_events (talent_id, event, created_at desc);
create index if not exists career_explore_events_card_idx
  on public.career_explore_events (card_id, event, created_at desc);

alter table public.career_explore_categories enable row level security;
alter table public.career_explore_cards enable row level security;
alter table public.career_explore_events enable row level security;
revoke all on public.career_explore_categories from public, anon, authenticated;
revoke all on public.career_explore_cards from public, anon, authenticated;
revoke all on public.career_explore_events from public, anon, authenticated;
grant all on public.career_explore_categories to service_role;
grant all on public.career_explore_cards to service_role;
grant all on public.career_explore_events to service_role;

-- 카드별로 몇 명이 열고·시작하고·보내고·숨겼는지(사람 수). handed_over는 실제로 맡긴 사람 수다:
-- 화면 열기 카드는 시작하기를 누른 사람, 나머지는 메시지가 채팅에 들어간 사람. 홈의 'N명이 맡겼어요'가 읽는다.
create or replace view public.career_explore_card_stats with (security_invoker = true) as
select
  c.id as card_id,
  c.title,
  c.status,
  count(distinct e.talent_id) filter (where e.event = 'open')::int as opened,
  count(distinct e.talent_id) filter (where e.event = 'start')::int as started,
  count(distinct e.talent_id) filter (where e.event = 'sent')::int as sent,
  count(distinct e.talent_id) filter (where e.event = 'hide')::int as hidden,
  count(distinct e.talent_id) filter (
    where (c.action = 'screen' and e.event = 'start') or (c.action <> 'screen' and e.event = 'sent')
  )::int as handed_over
from public.career_explore_cards c
left join public.career_explore_events e on e.card_id = c.id
group by c.id;

revoke all on public.career_explore_card_stats from public, anon, authenticated;
grant select on public.career_explore_card_stats to service_role;

comment on table public.career_explore_categories is '둘러보기 카테고리(전체 보기 위쪽 탭). 추천 탭은 featured_rank로 만들어 행이 없다.';
comment on table public.career_explore_cards is '둘러보기 카드. 문구·순서·아이콘·보류는 이 표에서 고친다. action: message·reply·screen.';
comment on table public.career_explore_events is '둘러보기 기록: open·start·sent·hide는 카드별, picked는 하루 한 번 홈에 고른 3개(detail.cards).';

insert into public.career_explore_categories (id, label, icon, sort_order) values
  ('find', '기회 찾기', '🗺️', 1),
  ('watch', '지켜보기', '👀', 2),
  ('choose', '기회 고르기', '🤔', 3),
  ('company', '회사 알아보기', '🏢', 4),
  ('apply', '지원', '🚀', 5),
  ('after_apply', '지원한 뒤', '⏳', 6),
  ('resume', '이력서·자료', '📄', 7),
  ('interview', '면접·대화 준비', '🎙️', 8),
  ('connect', '사람과 연결', '🤝', 9),
  ('career', '커리어 고민·시장', '🧭', 10),
  ('offer', '연봉·오퍼', '💰', 11),
  ('about_me', 'Harper에게 나를 알려 주기', '🙋', 12)
on conflict (id) do nothing;

insert into public.career_explore_cards
  (id, category_id, sort_order, icon, title, description, steps, action, request, screen, audience, tags, status, featured_rank, note)
values
  -- 1. 기회 찾기
  ('taste', 'find', 1, '👍', '좋은 회사, 싫은 회사를 기억해 둘게요',
   '몇 곳만 골라 주시면 왜 맞는지 설명할 수 있는 곳만 골라 와요. 다시 말씀하지 않아도 돼요.',
   '["회사 몇 곳을 보여 드려요","좋고 싫은 이유를 짧게 들어요","기억해 두고 다음 추천부터 반영해요"]',
   'message', '좋은 회사와 싫은 회사를 알려 줄게. 회사 몇 곳을 보여줘.', null,
   '추천에 반응이 적거나 싫어요가 많은 사람', '{star}', 'active', null, null),
  ('similar', 'find', 2, '🧲', '이 공고와 비슷한 곳을 더 찾아 드릴게요',
   '관심 있다고 하신 공고와 같은 일을 하는 자리를, 더 좋은 회사부터 찾아요.',
   '["그 공고에서 끌린 점을 여쭤봐요","같은 일을 하는 자리를 다른 회사에서 찾아요","붙을 만한 곳 가운데 좋은 회사부터 보여 드려요"]',
   'message', '관심 있다고 한 공고와 같은 일을 하는 자리를 다른 회사에서 더 찾아줘.', null,
   '공고에 좋아요를 누르거나 저장한 사람', '{personalized}', 'active', null, null),
  ('conditions', 'find', 3, '🎛️', '연봉·지역·재택 조건을 바꿔 다시 찾을게요',
   '바뀐 조건만 말씀해 주세요. 다음 검색부터 그 조건으로 찾아요.',
   '["바뀐 조건과 양보할 수 없는 조건을 들어요","검색 기준을 고쳐 다시 찾아요","새 조건에 가까운 곳부터 보여 드려요"]',
   'reply', null, null,
   '채팅에서 연봉·재택·지역을 말했거나, 조건 때문에 싫어요를 누른 사람', '{}', 'active', 5, null),
  ('exclude', 'find', 4, '🚫', '이 회사·계열사·산업은 빼고 찾을게요',
   '회사나 산업은 물론, ''영상 제출'' 같은 지원 조건도 말씀해 주시면 다음 추천에 반영해요.',
   '["빼고 싶은 곳과 이유를 들어요","기억해 두고 검색 기준에도 적어요","다음 추천부터 그런 곳은 빼고 골라요"]',
   'reply', null, null,
   '같은 회사나 산업에 싫어요를 여러 번 누른 사람', '{}', 'active', null, null),
  ('entry', 'find', 5, '🌱', '신입·인턴 자리만 따로 찾아 드릴게요',
   '경력을 요구하지 않는 정규직과 인턴만 모아서 보여 드려요.',
   '["원하는 직무와 지역을 확인해요","신입·인턴이나 경력 무관으로 뽑는 공고를 찾아요","자격 요건을 읽고 지원할 수 있는 곳만 보여 드려요"]',
   'message', '신입이나 인턴으로 지원할 수 있는 공고만 따로 찾아줘.', null,
   '경력이 짧거나 신입·인턴 자리를 찾는다고 말한 사람', '{}', 'active', null, null),
  ('cold_outreach', 'find', 6, '🚪', '공고가 없는 회사에도 먼저 연락해 드릴게요',
   '채용 사이트에 없는 자리도 있어요. 경력이 필요할 회사를 찾아, 결정하는 사람에게 직접 써요.',
   '["경력이 통할 만한 회사를 찾아 보여 드려요","그 회사의 최근 소식을 짚어, 대표나 팀장에게 보낼 짧은 메일을 써요","확인하시면 Gmail로 보내고, 답장이 오면 알려 드려요"]',
   'message', '공고가 없어도 내 경력이 필요할 만한 회사를 찾아서 먼저 연락해줘.', null,
   '가고 싶은 회사가 정해졌는데 그 회사에 열린 공고가 없는 사람', '{}', 'active', 3, null),
  ('overseas', 'find', 7, '🛂', '해외에서 일할 자리, 비자 지원까지 확인해 찾을게요',
   '일하고 싶은 나라를 알려 주세요. 그 나라의 공고를 찾고, 비자와 이주 지원이 적혀 있는지 공고마다 확인해요.',
   '["일하고 싶은 나라와 지금 비자 상황을 들어요","그 나라에서 경력이 통할 자리를 찾고, 공고와 채용 페이지에서 비자·이주 지원 문구를 확인해요","지원이 적힌 곳, 없는 곳, 확인이 안 되는 곳을 나눠 보여 드려요"]',
   'reply', null, null,
   '다른 나라에서 일하려는 사람. 해외 공고에 반응했거나 비자·이주를 말한 사람, 한국에서 일하려는 외국 국적자', '{}', 'active', null, null),
  ('company_roles', 'find', 8, '🗂️', '이 회사에 열린 자리를 전부 볼게요',
   '지금 본 공고보다 맞는 자리가 있는지, 회사가 어느 팀을 키우는지 함께 봐요.',
   '["그 회사에 열린 공고를 모두 모아요","어느 팀이 얼마나 뽑는지 정리해요","들어갈 만한 자리를 짚어 드려요"]',
   'message', '관심 있는 회사에 지금 열린 자리를 전부 보여줘.', null,
   '한 회사의 공고를 열어 보거나 저장한 사람', '{personalized}', 'active', null, null),
  ('evaluated', 'find', 9, '🔎', '제가 검토한 기회를 전부 보여 드릴게요',
   '추천한 곳뿐 아니라, 보고 나서 추천하지 않은 곳까지 다 볼 수 있어요.',
   '["검토한 공고와 회사를 목록으로 띄워요","눈에 띄는 곳을 골라 주시면 왜 추천하지 않았는지 말씀드려요","생각이 다르면 다음 추천 기준을 고쳐요"]',
   'screen', null, 'evaluated',
   '추천이 적다고 느끼거나 "더 보여 줘"라고 한 사람', '{}', 'active', null, null),
  ('parttime', 'find', 10, '⏱️', '파트타임·프로젝트·자문 자리도 찾아 볼게요',
   '풀타임이 아니어도 경험을 살릴 수 있는 일을 찾아요.',
   '["쓸 수 있는 시간과 원하는 일의 형태를 들어요","파트타임·계약·자문으로 사람을 찾는 회사를 찾아요","일의 범위와 조건을 정리해 보여 드려요"]',
   'reply', null, null,
   '풀타임이 아닌 일을 찾는 사람', '{}', 'held', null,
   '검색 도구(search_opportunities)에 파트타임·계약 인자가 없어 이런 공고는 늘 빠집니다'),

  -- 2. 지켜보기
  ('watch_company', 'watch', 1, '🔔', '당근·토스 등 원하는 회사의 새 공고, 매일 확인해 알려 드릴게요',
   '관심 회사에 맞는 자리가 열리면 그날 알려 드려요. 맞지 않는 공고로는 연락하지 않아요.',
   '["지켜볼 회사와 직무를 정해요","매일 그 회사의 공고를 확인해요","맞는 자리가 새로 열렸을 때만 알려 드려요"]',
   'message', '관심 있는 회사의 새 공고를 매일 확인해서, 나한테 맞는 자리가 열리면 알려줘.', null,
   '가고 싶은 회사가 정해진 사람. 회사 이름은 그 사람이 팔로우하거나 말한 회사로 채워요', '{star,personalized,scheduled}', 'active', 6, null),
  ('deadline', 'watch', 2, '⏰', '마감 전에 한 번 더 알려 드릴게요',
   '저장해 둔 공고의 마감이 다가오면 놓치지 않게 챙겨요.',
   '["공고에 적힌 마감일을 확인해요","마감 며칠 전에 다시 연락드려요","지원하기로 하면 바로 준비를 시작해요"]',
   'message', '저장한 공고들 마감이 다가오면 한 번 더 알려줘.', null,
   '마감일이 적힌 공고를 저장해 둔 사람', '{personalized,scheduled}', 'active', null, null),
  ('public_jobs', 'watch', 5, '🏛️', '공채달력에서 공기업 공고를 빼놓지 않고 볼게요',
   '새 공채가 열리면 자격 요건과 마감일을 정리해 알려 드려요.',
   '["공채달력을 정기적으로 확인해요","자격 요건이 맞는 공고만 골라요","마감일과 함께 알려 드려요"]',
   'message', '공채달력에서 공기업 공고를 빼놓지 않고 확인해서 알려줘.', null,
   '공기업이나 공공기관을 준비하는 사람', '{star,scheduled}', 'held', null,
   '공채달력 공고를 모으는 곳이 아직 없습니다'),

  -- 3. 기회 고르기
  ('prioritize', 'choose', 1, '🥇', '저장한 공고, 어디부터 지원할지 정해 드릴게요',
   '하는 일, 보상, 성장, 회사 안정성을 나란히 놓고 봐요.',
   '["저장한 공고를 모아 나란히 정리해요","붙을 가능성과 마감을 함께 봐요","먼저 할 한두 곳을 이유와 함께 말씀드려요"]',
   'message', '저장한 공고들 중에 어디부터 지원할지 정해줘.', null,
   '공고를 여러 개 저장했지만 아직 지원하지 않은 사람', '{}', 'active', null, null),
  ('chances', 'choose', 2, '🎯', '이 공고에 붙을 가능성을 솔직하게 봐 드릴게요',
   '자격 요건과 경력을 견줘, 될 만한지 있는 그대로 말씀드려요.',
   '["공고가 요구하는 것을 하나씩 읽어요","경력에서 맞는 점과 모자란 점을 짚어요","지원할지, 한다면 무엇을 보완할지 말씀드려요"]',
   'reply', null, null,
   '지원을 망설이는 사람, 요구 연차가 높은 공고를 저장한 사람', '{}', 'active', null, null),
  ('hidden_conditions', 'choose', 3, '🔦', '공고에 안 적힌 조건을 확인해 드릴게요',
   '실제로 하는 일, 출장, 온콜, 팀 규모처럼 공고만 봐서는 알기 어려운 것을 찾아봐요.',
   '["궁금한 점을 들어요","회사 자료와 공개된 정보를 찾아 읽어요","확인한 것과 못 한 것을 나누고, 못 한 것은 면접에서 물을 질문으로 드려요"]',
   'reply', null, null,
   '공고를 저장하고 조건을 물어본 사람', '{}', 'active', null, null),
  ('stay_or_go', 'choose', 4, '⚖️', '지금 옮길지, 남을지 같이 따져 볼게요',
   '지금 회사에 남는 것과 이 기회를 같은 기준으로 견줘요.',
   '["지금 회사에서 좋은 점과 아쉬운 점을 들어요","이 기회로 얻는 것과 잃는 것을 정리해요","지금 움직일지 기다릴지 제 의견을 말씀드려요"]',
   'reply', null, null,
   '재직 중이면서 오퍼나 면접을 앞둔 사람', '{}', 'active', null, null),

  -- 4. 회사 알아보기
  ('company_check', 'company', 1, '🧐', '들어가도 괜찮은 회사인지 알아봐 드릴게요',
   '사업, 매출과 투자, 인원 변화, 평판을 찾아 읽고, 확인된 것과 추정을 나눠요.',
   '["공식 자료, 기사, 공개된 후기를 찾아 읽어요","성장, 보상, 안정성을 중심으로 정리해요","확인하지 못한 것은 면접에서 물을 질문으로 드려요"]',
   'reply', null, null,
   '처음 듣는 회사나 스타트업에 관심을 보인 사람', '{}', 'active', null, null),
  ('who_they_hire', 'company', 2, '👥', '이 회사가 어떤 사람을 뽑아 왔는지 알아볼게요',
   '최근 입사자의 경력을 보면 회사가 찾는 사람이 보여요.',
   '["최근 합류한 사람들의 출신과 경력을 찾아요","공통점을 정리해요","경력이 그 기준에 맞는지 말씀드려요"]',
   'message', '지원하려는 회사가 최근에 어떤 사람들을 뽑아 왔는지 알아봐줘.', null,
   '한 회사에 지원을 준비하는 사람', '{personalized}', 'active', null, null),

  -- 5. 지원
  ('apply_link', 'apply', 1, '📮', '지원하려는 곳을 알려 주세요. 지원서까지 준비할게요',
   '원티드, 링크드인, 회사 채용 페이지 어디서 본 공고든 링크만 주시면 돼요.',
   '["공고를 열어 아직 받는 중인지, 자격 요건은 무엇인지 확인해요","경력과 맞는 점, 걸리는 점을 정리해 보여 드려요","채용 플랫폼에서 본 공고도 회사 채용 페이지를 찾아 지원서를 채우고, 제출 전에 확인받아요"]',
   'reply', null, null,
   '모든 사람. 특히 다른 곳에서도 공고를 찾아보는 사람', '{star}', 'active', 1, null),
  ('auto_prepare', 'apply', 2, '🤖', '기준에 다 맞는 공고는 지원서까지 준비해 둘게요',
   '정해 주신 조건을 모두 갖춘 공고만 골라 지원서를 채워 둬요. 보내는 건 확인하신 뒤예요.',
   '["꼭 맞아야 하는 조건을 같이 정해요","조건을 모두 갖춘 공고가 나오면 지원서를 채워 둬요","알려 드리고, 확인하시면 바로 제출해요"]',
   'message', '내 기준에 다 맞는 공고가 나오면 지원서까지 채워 두고 알려줘. 먼저 기준을 같이 정하자.', null,
   '조건이 분명하고 Harper로 지원해 본 사람', '{star,scheduled}', 'active', null,
   '예약 실행이 고르지 않은 공고의 지원서를 미리 채워 두는지는 아직 돌려 보지 않았습니다'),
  ('batch_apply', 'apply', 3, '📦', '저장한 공고, 한 번에 지원 준비할게요',
   '많이 넣기보다 붙을 만한 곳만 골라 같이 채워 두고, 한 화면에서 한 번에 확인받아요.',
   '["공고마다 회사 채용 페이지의 지원 경로를 찾아요","지원서를 모두 채워 한 화면에 모아 보여 드려요","확인하신 곳부터 하나씩 제출해요"]',
   'message', '저장한 공고들 중 붙을 만한 곳을 골라 지원서를 한 번에 준비해줘.', null,
   '공고를 여러 개 저장해 둔 사람', '{}', 'active', null, null),
  ('cover_letter', 'apply', 4, '✍️', '자기소개서와 지원 동기, 실제 경험으로 써 드릴게요',
   '어디서 본 듯한 AI 문장 말고, 실제로 한 일로 그 회사가 궁금해할 것부터 써요.',
   '["공고와 회사가 무엇을 원하는지 읽어요","경험에서 맞는 이야기를 골라요","초안을 보여 드리고 말씀에 따라 고쳐요"]',
   'reply', null, null,
   '자기소개서나 지원 동기를 요구하는 곳에 지원하는 사람', '{}', 'active', null, null),

  -- 6. 지원한 뒤
  ('applied_elsewhere', 'after_apply', 1, '🙅', '지원했거나 떨어진 곳은 다시 추천하지 않을게요',
   '알려 주시면 추천에서 빼고, 다음 지원에서 보완할 점을 찾아요.',
   '["지원한 곳과 결과를 들어요","적어 두고 같은 자리는 다시 추천하지 않아요","떨어진 곳은 공고와 낸 자료를 다시 보며 보완할 점을 찾아요"]',
   'reply', null, null,
   '다른 곳에도 지원 중인 사람, 이미 지원한 곳을 추천받은 적이 있는 사람', '{}', 'active', 4, null),
  ('status', 'after_apply', 2, '📊', '지원한 곳이 어디까지 왔는지 정리해 드릴게요',
   '어디에 냈고 무엇을 기다리는지 한눈에 보이게 정리해요.',
   '["Harper로 지원한 곳과 알려 주신 곳을 모아요","Gmail이 연결돼 있으면 결과 메일도 확인해요","곳마다 지금 단계와 다음 할 일을 알려 드리고, Harper가 연결한 회사에는 진행 상황을 대신 물어봐요"]',
   'message', '내가 지원한 곳들이 지금 어디까지 왔는지 정리해줘.', null,
   '지원한 곳이 여러 곳인 사람', '{}', 'active', null, null),
  ('schedule_interview', 'after_apply', 3, '📅', '면접 일정을 대신 조율해 드릴게요',
   '가능한 시간만 알려 주시면 회사와 날짜를 맞춰요.',
   '["가능한 날짜와 시간을 들어요","회사에 보낼 답장을 써서 확인받아요","정해진 일정을 적어 두고 면접 준비로 이어 가요"]',
   'reply', null, null,
   '면접 요청 메일을 받은 사람', '{}', 'active', null, null),

  -- 7. 이력서·자료
  ('tailor_resume', 'resume', 1, '✂️', '이력서를 이 공고에 맞게 다듬어 드릴게요',
   '공고마다 고쳐 쓰는 일은 제가 할게요. 필요한 곳만 고치고, 충분하면 그대로 쓰자고 말씀드려요.',
   '["공고의 기준에 비춰 지금 이력서에서 빠진 것을 짚어요","고칠 곳을 이유와 함께 하나씩 보여 드려요","고르신 것만 반영해 지원에 써요"]',
   'reply', null, null,
   '지원할 공고가 정해진 사람', '{}', 'active', 2, null),
  ('new_resume', 'resume', 2, '🔄', '새 이력서를 주시면 추천부터 다시 골라 드릴게요',
   '파일이든 링크드인·포트폴리오 링크든 주세요. 프로필과 다음 추천에 바로 반영해요.',
   '["새 이력서나 링크, 달라진 경력을 받아요","바뀐 점을 정리해 프로필에 반영해요","새 경력에 맞는 기회를 다시 찾아 보여 드려요"]',
   'reply', null, null,
   '이력서가 오래됐거나 경력이 바뀐 사람, 가입할 때 이력서를 내지 않은 사람', '{}', 'active', null, null),
  ('write_resume', 'resume', 3, '📝', '이력서를 새로 써 드릴게요. 영문도 돼요',
   '흩어진 경력을 모아 읽히는 이력서로 정리해요. 영어권 회사에 낼 영문판도 따로 만들어요.',
   '["지금 자료와 경력을 모아 읽어요","가려는 직무에 맞는 형식으로 새로 써요","확인받고 저장해요. 영문이 필요하면 따로 만들어요"]',
   'message', '내 이력서를 새로 써줘. 영문판이 필요하면 그것도.', null,
   '이력서가 없거나 영어권 회사에 지원하는 사람', '{}', 'active', null, null),
  ('portfolio', 'resume', 4, '🎨', '포트폴리오와 GitHub를 보고 고칠 점을 알려 드릴게요',
   '채용하는 사람의 눈으로 읽어요.',
   '["링크를 받아 공개된 내용을 읽어요","가려는 직무에서 눈에 띄는 점과 빠진 점을 짚어요","먼저 고칠 것부터 순서대로 알려 드려요"]',
   'reply', null, null,
   '개발자와 디자이너', '{}', 'active', null, null),
  ('linkedin', 'resume', 5, '💼', '링크드인 소개글을 써 드릴게요',
   '찾는 사람 눈에 띄도록 헤드라인과 소개글을 써요.',
   '["가려는 방향을 확인해요","경력에서 내세울 것을 골라 초안을 써요","말씀에 따라 고치고, 붙여 넣을 수 있게 드려요"]',
   'message', '링크드인 헤드라인과 소개글을 써줘.', null,
   '링크드인으로 가입했거나 헤드헌터 연락을 받고 싶은 사람', '{}', 'active', null, null),
  ('assignment', 'resume', 6, '🧪', '과제·케이스 결과물, 내기 전에 같이 볼게요',
   '평가하는 사람 입장에서 한 번 봐요.',
   '["과제 설명과 결과물을 받아요","요구한 것을 다 채웠는지, 어디가 약한지 짚어요","고칠 곳과 예상 질문을 알려 드려요"]',
   'reply', null, null,
   '과제 전형이 있는 회사에 지원한 사람', '{}', 'active', null, null),
  ('case_study', 'resume', 7, '📚', '프로젝트를 케이스 스터디로 정리해 드릴게요',
   '한 일을 문제, 한 일, 결과의 순서로 읽히게 정리해요.',
   '["프로젝트에서 한 일을 들어요","문제, 한 일, 결과의 순서로 써요","이력서나 포트폴리오에 넣을 수 있게 드려요"]',
   'reply', null, null,
   'PM, 디자이너, 컨설팅처럼 포트폴리오가 필요한 사람', '{}', 'active', null, null),

  -- 8. 면접·대화 준비
  ('interview_prep', 'interview', 1, '📋', '면접이 잡히면 그 회사에 맞춰 준비해 드릴게요',
   '공고, 최근 소식, 공개된 면접 후기로 그 면접에 맞게 준비해요.',
   '["공고 요구사항과 경험을 짝지어 정리해요","최근 소식과 면접 후기로 예상 질문을 뽑아요","답을 같이 다듬고, 회사에 물어볼 질문도 준비해요"]',
   'reply', null, null,
   '면접 일정이 잡힌 사람', '{}', 'active', null, null),
  ('mock_interview', 'interview', 2, '🎧', 'Harper와 모의면접을 해요. 전화로도 돼요',
   '실제 면접처럼 묻고, 끝나면 약했던 답을 짚어요. 녹화 면접이나 AI 면접도 연습할 수 있어요.',
   '["어느 회사의 어떤 면접인지 정해요","채팅이나 통화로 면접처럼 질문해요","끝나면 약했던 답과 고칠 방법을 알려 드려요"]',
   'message', '모의면접을 해 보고 싶어.', null,
   '면접을 앞둔 사람, 면접에서 자주 떨어진다는 사람', '{}', 'active', null, null),
  ('quit_reason', 'interview', 3, '🚶', '퇴사 이유, 면접에서 어떻게 말할지 정리할게요',
   '진짜 이유는 그대로 두고, 솔직하면서도 앞을 보는 말로 다듬어요.',
   '["실제로 옮기려는 이유를 편하게 들어요","면접관이 그 질문으로 무엇을 확인하려는지 짚어요","거짓 없이 말할 수 있는 답으로 같이 다듬어요"]',
   'reply', null, null,
   '재직 중이거나 짧게 다니고 옮기려는 사람', '{}', 'active', null, null),
  ('coffee_chat', 'interview', 4, '☕', '커피챗 전에 물어볼 것을 준비해 드릴게요',
   '만날 사람과 회사를 미리 알아보고 질문을 정해요.',
   '["누구를 왜 만나는지 들어요","그 사람과 회사를 찾아봐요","물을 질문과 짧은 자기소개를 준비해요"]',
   'reply', null, null,
   '커피챗이나 리크루터 통화를 앞둔 사람', '{}', 'active', null, null),
  ('interview_review', 'interview', 5, '🪞', '면접을 보고 오면 같이 돌아볼게요',
   '기억이 생생할 때 정리해 두면 다음 면접이 쉬워져요.',
   '["받은 질문과 하신 답을 들어요","잘한 답과 아쉬운 답을 짚어요","다음 단계 준비와 감사 메일을 챙겨요"]',
   'reply', null, null,
   '방금 면접을 보고 온 사람', '{}', 'active', null, null),

  -- 9. 사람과 연결
  ('referral', 'connect', 1, '🙏', '아는 사람에게 보낼 소개 부탁 메시지를 써 드릴게요',
   '소개를 거친 지원은 면접으로 이어지는 경우가 많아요. 부담 없이 읽힐 부탁 글을 써요.',
   '["그 회사에 아는 사람이나 동문이 있는지 여쭤봐요","어떤 자리에 왜 관심 있는지 담아 짧게 써요","보낼 곳에 맞게 다듬어 드려요"]',
   'reply', null, null,
   '가고 싶은 회사가 정해진 사람', '{}', 'active', null, null),
  ('hiring_manager', 'connect', 2, '📧', '채용을 정하는 사람에게 직접 연락해 드릴게요',
   '지원 양식만 내지 않고, 그 회사에서 사람을 뽑는 사람에게도 짧은 메일을 써요.',
   '["채용을 정하는 사람과 공개된 연락처를 찾아요","그 회사의 최근 소식을 짚어 짧게 써요","지원서와 함께, 확인하시면 Gmail로 보내요"]',
   'message', '지원한 회사에서 채용을 정하는 사람에게 보낼 짧은 메일을 써줘.', null,
   '지원서를 낸 사람, 특히 작은 회사에 지원한 사람', '{personalized}', 'active', null, null),

  -- 10. 커리어 고민·시장
  ('career_worry', 'career', 1, '💭', '답이 안 나오는 이직 고민, 같이 정리할게요',
   '이직이 길어지고 지칠 때도 괜찮아요. 이야기하다 보면 다음에 할 일이 보여요.',
   '["지금 고민을 편하게 들려주세요","걸리는 점과 선택지를 나눠 봐요","다음에 해 볼 일을 한두 개 정해요"]',
   'reply', null, null,
   '이직 준비가 길어졌거나 방향을 못 정한 사람', '{}', 'active', null, null),
  ('weekly_plan', 'career', 2, '🗓️', '이번 주 이직 할 일, 바쁜 일정에 맞춰 짜 드릴게요',
   '일과 같이 하려면 시간이 모자라요. 매주 한 번, 그 주에 할 것만 골라 드려요.',
   '["이번 주에 쓸 수 있는 시간을 들어요","마감, 답장, 준비할 것 가운데 이번 주 것만 골라요","매주 정한 날 아침에 할 일을 정리해 보내 드려요"]',
   'message', '이번 주 이직 준비로 할 일을 내 일정에 맞게 짜줘. 매주 한 번 정리해서 보내줘.', null,
   '재직 중이라 이직에 쓸 시간이 모자란 사람', '{scheduled}', 'active', null, null),
  ('next_step', 'career', 3, '💡', '지금 하면 좋은 일을 알려 드릴게요',
   '지금 상황에서 가장 도움이 될 일을 골라 드려요.',
   '["지금까지 진행된 일을 확인해요","미뤄 둔 것과 놓친 것을 찾아요","먼저 할 일부터 순서대로 알려 드려요"]',
   'message', '지금 하면 좋은 일을 알려줘.', null,
   '오랜만에 다시 들어온 사람', '{}', 'active', null, null),
  ('role_fit', 'career', 4, '🧩', '경력으로 잘할 수 있는 직무를 찾아 드릴게요',
   '지금 직무 이름에 갇히지 않고, 경험이 통하는 다른 자리도 봐요.',
   '["해 온 일과 잘한 일을 살펴봐요","그 경험을 찾는 직무를 골라요","직무마다 실제 공고를 예로 보여 드려요"]',
   'message', '내 경력으로 잘할 수 있는 직무를 찾아줘. 지금 직무 말고 다른 자리도.', null,
   '직무를 바꾸려는 사람, 추천 직무가 안 맞는다고 한 사람', '{}', 'active', null, null),
  ('market', 'career', 5, '📈', 'FDE 이직 시장이 바뀔 때마다 정리해서 알려 드릴게요',
   '새 공고, 채용을 늘리는 회사, 공개된 연봉의 변화를 모아 달라진 점만 알려 드려요.',
   '["관련 공고와 소식을 매주 모아요","지난번과 달라진 점만 골라요","의미 있는 변화가 있을 때만 알려 드려요"]',
   'message', '내 직무의 이직 시장을 정리해 주고, 의미 있는 변화가 있을 때마다 알려줘.', null,
   '한 직무를 오래 지켜보는 사람. FDE 자리에는 그 사람의 직무를 채워요', '{star,personalized,scheduled}', 'active', null, null),
  ('skills', 'career', 6, '🎓', '배우면 좋을 기술과 자격증을 알려 드릴게요',
   '가고 싶은 자리의 공고가 실제로 요구하는 것에서 골라요.',
   '["가려는 직무를 확인해요","그 직무의 공고가 자주 요구하는 것을 모아요","경력에서 빠진 것부터 순서대로 알려 드려요"]',
   'message', '내가 가려는 직무에서 배우면 좋을 기술과 자격증을 알려줘.', null,
   '신입, 직무를 바꾸려는 사람', '{}', 'active', null, null),

  -- 11. 연봉·오퍼
  ('salary_reach', 'offer', 1, '💵', '원하는 연봉에 닿을 곳인지 봐 드릴게요',
   '공고와 회사가 밝힌 연봉을 먼저 찾고, 없으면 공개된 자료로 가늠해요.',
   '["공고와 회사가 밝힌 보상을 찾아요","없으면 비슷한 자리의 공개된 자료로 가늠해요","원하는 연봉에 닿을지, 확인된 것과 추정을 나눠 말씀드려요"]',
   'reply', null, null,
   '연봉을 조건으로 말한 사람', '{}', 'active', null, null),
  ('offer', 'offer', 2, '🧮', '오퍼를 받으면 협상할 거리부터 찾아 드릴게요',
   '기본급, 보너스, 주식, 복지를 지금 받는 것과 같은 기준으로 견주고, 요청해 볼 만한 것을 골라요.',
   '["받은 오퍼와 지금 보상을 같은 기준으로 정리해요","요청해 볼 만한 것과 그 근거를 짚어요","회사에 보낼 답장을 써서 확인받아요"]',
   'reply', null, null,
   '오퍼를 받았거나 최종 면접 중인 사람', '{}', 'active', null, null),

  -- 12. Harper에게 나를 알려 주기
  ('call', 'about_me', 1, '📞', 'Harper와 통화 한번 해요. 이력서에 없는 경험을 이야기해 주세요',
   '이야기만 하시면 경력기술서로 정리하고, 다음 추천과 지원서에도 써요.',
   '["궁금한 경험부터 짧게 물어봐요","대화에서 나온 일과 성과를 경력기술서로 정리해 보여 드려요","확인한 내용을 다음 추천과 지원서에 써요"]',
   'screen', null, 'call',
   '아직 통화를 하지 않았거나 이력서가 짧은 사람', '{star}', 'active', 7,
   '통화가 끝난 뒤 경력기술서 문서가 실제로 남는지는 아직 돌려 보지 않았습니다'),
  ('gmail', 'about_me', 2, '📬', 'Gmail을 연결해 주세요. 지원 결과 메일을 대신 확인할게요',
   '서류 결과나 면접 일정 메일이 오면 정리해서 알려 드리고 다음 할 일을 준비해요.',
   '["채용 관련 메일만 골라 읽어요","결과와 일정을 정리해 알려 드려요","면접이 잡히면 준비를 바로 시작해요"]',
   'screen', null, 'gmail',
   '지원한 곳이 있는데 Gmail을 연결하지 않은 사람', '{star}', 'active', 8, null),
  ('chatgpt', 'about_me', 3, '🧠', 'ChatGPT에 이 프롬프트를 넣고, 나온 결과를 붙여 주세요',
   'ChatGPT가 이미 아는 경력과 고민을 한 번에 옮겨 와요. 처음부터 다시 설명하지 않아도 돼요.',
   '["복사할 프롬프트를 드려요","ChatGPT에 붙여 넣고 나온 답을 그대로 가져와 주세요","내용을 정리해 보여 드리고, 맞는 것만 기억해요"]',
   'reply', null, null,
   'ChatGPT를 써 왔거나 막 가입한 사람', '{star}', 'active', null, null),
  ('calendar', 'about_me', 4, '📆', '캘린더를 연결해 주세요. 면접 일정을 맞춰 잡을게요',
   '비어 있는 시간을 보고 면접 날짜를 제안해요. 답장과 일정은 확인받고 넣어요.',
   '["구글 캘린더를 연결해 주세요","면접 요청이 오면 비어 있는 시간을 확인해요","가능한 시간으로 답장을 써서 확인받고, 정해지면 일정에 넣어요"]',
   'screen', null, 'calendar',
   '면접 요청을 받았거나 면접 일정이 잡힌 사람', '{}', 'active', null, null)
on conflict (id) do nothing;
