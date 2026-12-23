-- Connections (src/lib/connections/README.md): people ask Harper for people, Harper asks people, and
-- several people share a room. Everything Harper reads and writes there is a Markdown file in
-- harper_files. What crossed between two people (asked, answered, connected) is a fact in
-- harper_ledger; the current state is read by folding those facts in order. A room's conversation is
-- harper_room_messages.
--
-- Only server code reads and writes these tables (service role). Who may read which path is decided
-- in that code, not by row level security policies: the workspace adapter maps a person's own paths
-- onto these (src/lib/career/workspace/adapters/connections.ts), and mayActFor in
-- src/lib/connections/requests.ts says who may act on a request.

-- Every Markdown file, at its stored path:
--   requests/<request id>/REQUEST.md | SHARE.md | <notes>.md
--   rooms/<room id>/ROOM.md, rooms/<room id>/files/<name>.md
--   people/<person id>/MATCHING.md
--   open/<request id>.md      what an open request shows to anyone (a copy of its SHARE.md)
--   invites/<email>/<room id> a room invitation waiting for that address to sign in
--   on/<person id>            the person has connections turned on
create table if not exists public.harper_files (
  -- "C": listings are ordered by character in every database, whatever its language, and a folder listing
  -- (path like 'requests/<id>/%') is served by the primary key's own index.
  path text collate "C" primary key,
  body text not null default '',
  -- Compared on every update: a writer that read an older revision changes nothing.
  revision integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.harper_files enable row level security;
revoke all on table public.harper_files from public, anon, authenticated;
grant select, insert, update, delete on table public.harper_files to service_role;

-- Facts, appended and never changed. `kind` is one of FACT_KINDS in src/lib/connections/types.ts.
create table if not exists public.harper_ledger (
  id bigint generated always as identity primary key,
  kind text not null,
  request_id uuid,
  room_id uuid,
  -- The person on the other side of a request, or the member a room fact is about.
  person_id uuid,
  -- Whose Harper run or click wrote the fact; null when the server wrote it on its own.
  actor_id uuid,
  -- The words that crossed (why this person came to mind, the note passed on).
  body text not null default '',
  info jsonb not null default '{}'::jsonb,
  -- Set on facts that may be recorded only once, for example one ask per request and person
  -- ('reach:<request id>:<person id>'). A second insert with the same key is refused.
  key text unique,
  created_at timestamptz not null default now()
);
create index if not exists harper_ledger_request_idx on public.harper_ledger (request_id, id) where request_id is not null;
create index if not exists harper_ledger_room_idx on public.harper_ledger (room_id, id) where room_id is not null;
create index if not exists harper_ledger_person_idx on public.harper_ledger (person_id, id) where person_id is not null;
-- Read across everyone, by kind alone: which requests are living, who has too much waiting for them, whom to look after.
create index if not exists harper_ledger_kind_idx on public.harper_ledger (kind, id);
create index if not exists harper_ledger_actor_kind_idx on public.harper_ledger (actor_id, kind) where actor_id is not null;
alter table public.harper_ledger enable row level security;
revoke all on table public.harper_ledger from public, anon, authenticated;
grant select, insert on table public.harper_ledger to service_role;

-- A room's conversation: what members wrote (author_id) and what Harper answered (author_id null).
create table if not exists public.harper_room_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null,
  author_id uuid,
  body text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists harper_room_messages_room_idx on public.harper_room_messages (room_id, id);
alter table public.harper_room_messages enable row level security;
revoke all on table public.harper_room_messages from public, anon, authenticated;
grant select, insert on table public.harper_room_messages to service_role;
