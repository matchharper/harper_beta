-- The Harper phone app (harper_beta/mobile) shows /career in a WebView. While the
-- app is open the page reports it here; when the app goes to the background it
-- reports closed. A Harper chat message that arrives while the app is closed is
-- sent to the phone as a push notification. While the app is open nothing is sent.
--
-- A phone that stops reporting without a close (the app killed, its page
-- suspended) counts as closed once its last report is older than p_open_seconds.

create table if not exists public.career_app_devices (
  push_token text primary key,
  user_id uuid not null,
  platform text,
  seen_at timestamptz not null default now(),
  closed_at timestamptz,
  -- The last Harper message sent to this phone; each push carries the latest one.
  last_message_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists career_app_devices_user_idx on public.career_app_devices (user_id);
alter table public.career_app_devices enable row level security;
revoke all on table public.career_app_devices from public, anon, authenticated;
grant select, insert, update, delete on table public.career_app_devices to service_role;

-- Claims, for each closed app, the latest Harper chat message that came after it
-- was last open. Claiming records the message first, so two dispatchers never
-- send the same one.
create or replace function public.claim_career_app_pushes_v1(p_open_seconds integer, p_limit integer default 100)
returns table (push_token text, platform text, user_id uuid, message_id bigint, content text)
language sql security invoker set search_path='' as $$
  with due as (
    select d.push_token, latest.id as message_id, latest.content
    from public.career_app_devices d
    cross join lateral (
      select m.id, m.content from public.talent_messages m
      where m.user_id=d.user_id and m.role='assistant' and m.message_type='chat'
        and m.created_at > coalesce(d.closed_at, d.seen_at)
        and m.id > coalesce(d.last_message_id, 0)
        and coalesce(btrim(m.content), '') <> ''
      order by m.created_at desc, m.id desc
      limit 1
    ) latest
    where (d.closed_at is not null or d.seen_at < now() - make_interval(secs => p_open_seconds))
      and not exists (select 1 from public.talent_users t where t.user_id=d.user_id and t.deleted_at is not null)
    order by latest.id
    limit p_limit
    for update of d skip locked
  )
  update public.career_app_devices d set last_message_id=due.message_id
  from due where d.push_token=due.push_token
  returning d.push_token, d.platform, d.user_id, due.message_id, due.content
$$;

revoke all on function public.claim_career_app_pushes_v1(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_career_app_pushes_v1(integer, integer) to service_role;
