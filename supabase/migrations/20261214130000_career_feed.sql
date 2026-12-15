-- Career feed: things worth knowing for a person's career that are not a posting or a company to apply to.
--
-- career_feed_items is one shared list every Career user reads from: events, sign-ups with a deadline, what a
-- company is doing, hiring at scale, market numbers, and rules that change who can work where. Listings and
-- counts are collected once a day (src/lib/career/feed/refresh.ts); news that has to be looked for is added by a
-- scheduled editor (docs/career-feed-editor-ko.md). Nothing in it is written for one person.
-- career_feed_picks is what one person was shown from that list and how they reacted. Picks are chosen when the
-- person opens the feed (src/lib/career/feed/pick.ts), so the cost follows visitors, not sign-ups.

begin;

create table if not exists public.career_feed_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  -- Where the item came from and that source's own id for it. Collecting the same thing again updates the row.
  source text not null,
  source_key text not null,
  url text,
  title text not null,
  body text,
  image_url text,
  -- Set when the item is about one company; a person who reacted to that company sees it without a model call.
  company_workspace_id uuid references public.company_workspace(company_workspace_id) on delete set null,
  -- ISO country codes the item matters in; null when it is not tied to a place.
  countries text[],
  location text,
  starts_at timestamptz,
  ends_at timestamptz,
  deadline timestamptz,
  published_at timestamptz,
  -- After this the item is no longer picked or shown.
  expires_at timestamptz not null,
  -- What the source said, kept for the choice of who sees it (description, organizer, categories, numbers).
  facts jsonb not null default '{}'::jsonb,
  -- { "ko": { "title", "body" }, "en": { "title", "body" } } where the item was written in both.
  localized jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source, source_key)
);

create index if not exists career_feed_items_live_idx on public.career_feed_items (expires_at, kind);
create index if not exists career_feed_items_company_idx on public.career_feed_items (company_workspace_id)
  where company_workspace_id is not null;

create table if not exists public.career_feed_picks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.talent_users(user_id) on delete cascade,
  item_id uuid not null references public.career_feed_items(id) on delete cascade,
  -- Why this person sees it, as a fact the screen can say: liked, saved, applied, followed; null when chosen by fit.
  reason text,
  score numeric,
  status text not null default 'new',
  status_at timestamptz,
  picked_at timestamptz not null default now(),
  unique (user_id, item_id)
);

create index if not exists career_feed_picks_user_idx on public.career_feed_picks (user_id, picked_at desc);

-- When the feed was last chosen for a person, so opening it again the same day reads what is saved.
create table if not exists public.career_feed_visits (
  user_id uuid primary key references public.talent_users(user_id) on delete cascade,
  picked_at timestamptz not null
);

alter table public.career_feed_items enable row level security;
alter table public.career_feed_picks enable row level security;
alter table public.career_feed_visits enable row level security;
revoke all on public.career_feed_items from public, anon, authenticated;
revoke all on public.career_feed_picks from public, anon, authenticated;
revoke all on public.career_feed_visits from public, anon, authenticated;
grant all on public.career_feed_items to service_role;
grant all on public.career_feed_picks to service_role;
grant all on public.career_feed_visits to service_role;

commit;
