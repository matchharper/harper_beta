-- Under the Harper runtime a background run's final text reaches the person in chat, unless it starts with
-- the no-reply marker, the run already messaged them, or it is the nightly memory review (chatTurn.ts).
-- The marker is taken off before the text is kept, so the next run of the same reservation and the nightly
-- review could not tell what the person actually saw, and every earlier conclusion read as undelivered.
-- The conclusion now keeps whether its text was delivered. Rows kept before this have no such fact; their
-- runs ran the legacy runtime, whose final text was never delivered.
begin;

drop function if exists public.record_career_run_conclusion_v1(uuid, uuid, text);
create function public.record_career_run_conclusion_v1(p_talent uuid, p_run uuid, p_text text, p_delivered boolean default null)
returns void language sql security invoker set search_path = '' as $$
  update public.opportunity_discovery_run
  set coverage = coalesce(coverage, '{}'::jsonb)
    || jsonb_build_object('conclusion', jsonb_build_object('text', p_text, 'at', now())
      || case when p_delivered is null then '{}'::jsonb else jsonb_build_object('delivered', p_delivered) end)
  where id = p_run and talent_id = p_talent and nullif(btrim(coalesce(p_text, '')), '') is not null;
$$;

drop function if exists public.read_career_source_conclusions_v1(uuid, uuid, jsonb);
create function public.read_career_source_conclusions_v1(p_talent uuid, p_run uuid, p_sources jsonb)
returns table(source_kind text, source_id text, run_id uuid, conclusion text, concluded_at timestamptz, delivered boolean)
language sql stable security invoker set search_path = '' as $$
  select s->>'sourceKind', s->>'sourceId', r.id, r.coverage->'conclusion'->>'text', (r.coverage->'conclusion'->>'at')::timestamptz,
    coalesce((r.coverage->'conclusion'->>'delivered')::boolean, false)
  from jsonb_array_elements(p_sources) as s
  cross join lateral (
    select run.id, run.coverage
    from public.opportunity_discovery_run run
    where run.talent_id = p_talent and run.id <> p_run
      and run.coverage ? 'conclusion'
      and run.trigger_payload->'sourceEvents'
        @> jsonb_build_array(jsonb_build_object('sourceKind', s->>'sourceKind', 'sourceId', s->>'sourceId'))
    order by (run.coverage->'conclusion'->>'at')::timestamptz desc
    limit 1
  ) r;
$$;

revoke all on function public.record_career_run_conclusion_v1(uuid, uuid, text, boolean),
  public.read_career_source_conclusions_v1(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_career_run_conclusion_v1(uuid, uuid, text, boolean),
  public.read_career_source_conclusions_v1(uuid, uuid, jsonb) to service_role;

commit;
