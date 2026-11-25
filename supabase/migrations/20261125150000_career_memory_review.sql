-- Harper's nightly memory review (research_notes/harper-agent-redesign/README.md 6.6; Muse dreaming,
-- dots reflection, OpenClaw's daily cleanup).
--
-- During a conversation Harper writes its files in the moment, between other work. Once a day ends, a
-- person who talked with Harper or reacted to opportunities that day gets one background run that reads
-- the day again and tidies USER.md, HARPER.md, the goals, companies/ and PREFERENCES.md (the memory-review
-- skill). The web enforces what the run may do: it reads and changes Harper's files only, its final text
-- stays private, and the files as they were before the run are kept on the run (coverage.memoryReview).
--
-- One run per person per day (its dedupe key). It waits while another Career run of the person is active
-- and is tried again on the next collection the same day. Test accounts are left out, as their schedules are.
begin;

create or replace function public.enqueue_career_memory_reviews(p_now timestamptz default now(), p_limit integer default 100)
returns uuid[] language plpgsql security invoker set search_path='' as $$
declare
  review_day date := (p_now at time zone 'Asia/Seoul')::date - 1;
  day_start timestamptz := review_day::timestamp at time zone 'Asia/Seoul';
  day_end timestamptz := (review_day + 1)::timestamp at time zone 'Asia/Seoul';
  c record; v_run uuid; ids uuid[] := '{}';
begin
  -- The day under review has ended; reviews start a little after midnight in Seoul.
  if extract(hour from (p_now at time zone 'Asia/Seoul')) < 2 then return ids; end if;
  for c in
    select u.user_id,
      (select count(*) from public.talent_messages m where m.user_id=u.user_id and m.role='user'
        and coalesce(m.message_type,'chat') not in ('profile_submit','onboarding_completion_next_steps','session_reengagement_skip')
        and m.created_at>=day_start and m.created_at<day_end) as messages,
      (select count(*) from public.talent_opportunity_recommendation r where r.talent_id=u.user_id
        and r.feedback_at>=day_start and r.feedback_at<day_end) as reactions
    from public.talent_users u
    where u.deleted_at is null
      and not exists(select 1 from public.talent_test_accounts t where t.user_id=u.user_id)
      and not exists(select 1 from public.opportunity_discovery_run d
        where d.dedupe_key='career_memory_review:'||u.user_id||':'||review_day::text)
      and (exists(select 1 from public.talent_messages m where m.user_id=u.user_id and m.role='user'
            and coalesce(m.message_type,'chat') not in ('profile_submit','onboarding_completion_next_steps','session_reengagement_skip')
            and m.created_at>=day_start and m.created_at<day_end)
        or exists(select 1 from public.talent_opportunity_recommendation r where r.talent_id=u.user_id
            and r.feedback_at>=day_start and r.feedback_at<day_end))
    order by u.user_id
    limit greatest(coalesce(p_limit, 100), 0)
  loop
    perform pg_advisory_xact_lock(hashtextextended(c.user_id::text||':career_processing',0));
    if exists(select 1 from public.opportunity_discovery_run where talent_id=c.user_id and status in ('queued','running','handed_off')
      and trigger_payload->>'runContract'='career_agent_v1') then continue; end if;
    insert into public.opportunity_discovery_run(talent_id,trigger,run_mode,status,dedupe_key,trigger_payload)
    values(c.user_id,'career_memory_review','refresh','queued','career_memory_review:'||c.user_id||':'||review_day::text,
      jsonb_build_object('runContract','career_agent_v1','contactScope','none','reviewDay',review_day::text,
        'messageCount',c.messages,'reactionCount',c.reactions))
    on conflict do nothing returning id into v_run;
    if v_run is not null then ids := array_append(ids, v_run); end if;
  end loop;
  return ids;
end $$;

revoke all on function public.enqueue_career_memory_reviews(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.enqueue_career_memory_reviews(timestamptz, integer) to service_role;

commit;
