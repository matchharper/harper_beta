-- Fix for 20261202200000 (applied 2026-12-02 20:51 KST): its second default run cancelled itself.
--
-- enqueue_career_processing paused the reservation right after making someone's second run, and the pause raised the
-- reservation's directive_revision. A run checks at start that its reservation's directive_revision is the one it was
-- made from (assertCareerSourceEventsCurrent), so the second run found its source changed and was cancelled: the first
-- one, at 21:09 KST, ended 14 seconds after it was made, and nothing was sent.
--
-- Now the reservation stays as it is when the second run is made and pauses at its next occurrence, without a run
-- (the path that already pauses reservations whose two runs are behind them). The second run still learns it is the
-- last (signupContact run 2 of 2). enqueue_career_processing is replaced whole from 20261202200000, without the
-- pause after the second run.
--
-- The one reservation paused by that path whose run was cancelled goes back to active at the time it already had
-- (2026-12-05 21:09 KST); its second run comes then, since a cancelled run does not count.
begin;

create or replace function public.enqueue_career_processing(p_talent uuid,p_sources uuid[],p_schedules jsonb,p_now timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_run_id uuid; s public.talent_agent_schedules; d public.career_daily_sources; item jsonb;
 events jsonb:='[]'; included uuid[]:='{}'; batch_day text; periodic_only boolean:=true; has_periodic boolean:=false;
 signup_runs integer; signup_done uuid[]:='{}'; scheduled integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_talent::text||':career_processing',0));
 if not exists(select 1 from public.talent_users where user_id=p_talent and deleted_at is null) then return null; end if;
 if exists(select 1 from public.opportunity_discovery_run where talent_id=p_talent and status in ('queued','running','handed_off')
   and trigger_payload->>'runContract'='career_agent_v1') then return null; end if;
 for d in select * from public.career_daily_sources where id=any(p_sources) and talent_id=p_talent
   and finished_at is null and cancelled_at is null and available_at<=p_now for update loop
   if d.run_id is not null and exists(select 1 from public.opportunity_discovery_run where id=d.run_id and status not in ('failed','cancelled')) then continue; end if;
   if not public.career_daily_source_current(d.id,p_talent,p_now) then continue; end if;
   events:=events||jsonb_build_array(d.event||jsonb_build_object('dailySourceId',d.id)); included:=array_append(included,d.id); periodic_only:=false;
 end loop;
 for item in select value from jsonb_array_elements(p_schedules) loop
   select * into s from public.talent_agent_schedules where id=(item->>'id')::uuid and talent_id=p_talent for update;
   if not found or s.status<>'active' or s.revision<>(item->>'revision')::bigint or s.next_run_at is distinct from (item->>'dueAt')::timestamptz then return null; end if;
   if s.next_run_at>p_now and not (s.target_refs->>'flexibleTiming'='true'
     and (s.next_run_at at time zone 'Asia/Seoul')::date=(p_now at time zone 'Asia/Seoul')::date) then return null; end if;
   -- Harper's periodic run waits only for stopped contact.
   if s.schedule_key='career_check_in' and not exists(select 1 from public.talent_setting where user_id=p_talent
     and status is distinct from 'stopped') then return null; end if;
   -- Someone who has not finished signing up and has not written to Harper gets two default runs (Shaun 12/02).
   signup_runs:=case when s.schedule_key='career_check_in' then public.career_signup_contact_runs(p_talent) end;
   if signup_runs>=2 then signup_done:=array_append(signup_done,s.id); continue; end if;
   scheduled:=scheduled+1;
   if s.schedule_key='career_check_in' then has_periodic:=true; else periodic_only:=false; end if;
   events:=events||jsonb_build_array(jsonb_build_object('sourceKind','schedule','sourceId',s.id,'revision',s.directive_revision,
     'scheduleRevision',s.revision,'occurredAt',s.next_run_at,'title',s.title,'instruction',s.instruction,
     'targetRefs',s.target_refs,'timezone',s.timezone,'recurrence',s.recurrence,'intervalDays',s.interval_days,'scheduleKey',s.schedule_key)
     ||case when signup_runs is null then '{}'::jsonb else jsonb_build_object('signupContact',jsonb_build_object('run',signup_runs+1,'of',2,
       'nextAt',case when signup_runs=0 then item->>'nextAt' end)) end);
 end loop;
 -- Its two runs are behind it: the reservation pauses without a run, whatever else this call does. It pauses at
 -- the occurrence after the second run, not when that run is made: a run whose reservation changed its directive
 -- revision meanwhile is cancelled as stale (assertCareerSourceEventsCurrent).
 update public.talent_agent_schedules set status='paused',target_refs=target_refs||'{"signupContactsDone":true}',
   revision=revision+1,directive_revision=directive_revision+1,updated_at=p_now where id=any(signup_done);
 if jsonb_array_length(events)=0 then return null; end if;
 if cardinality(included)>0 then
   batch_day:=(p_now at time zone 'Asia/Seoul')::date::text;
   -- A fixed user reservation may still run after today's batch, but it must
   -- not create another daily batch merely because more low-priority work arrived.
   if exists(select 1 from public.opportunity_discovery_run where talent_id=p_talent and trigger_payload->>'dailyBatchDate'=batch_day) then
     if scheduled=0 then return null; end if;
     batch_day:=null;
   end if;
 end if;
 insert into public.opportunity_discovery_run(talent_id,trigger,run_mode,status,dedupe_key,trigger_payload)
 values(p_talent,case when cardinality(included)>0 then 'career_daily_due' else 'career_schedule_due' end,'refresh','queued',
   'career_processing:'||p_talent||':'||(p_now at time zone 'Asia/Seoul')::date::text||':'||md5(events::text),jsonb_build_object('runContract','career_agent_v1',
     'contactScope',case when periodic_only then 'career_periodic' else 'delegated_work' end,
     'dailyBatchDate',batch_day,'sourceEvents',events,
     'instruction',case when has_periodic
       then 'Handle these current sources together using the candidate context and recent contact history. Combine useful candidate-facing updates in one contact when appropriate.'
       else 'Handle these current sources together using the candidate context and recent contact history. Combine useful candidate-facing updates in one contact when appropriate. Do not start unrelated periodic discovery.' end))
 on conflict do nothing returning id into v_run_id;
 if v_run_id is null then return null; end if;
 for d in select * from public.career_daily_sources where id=any(included) loop
   update public.career_daily_sources set run_id=v_run_id where id=d.id;
 end loop;
 for item in select value from jsonb_array_elements(p_schedules) loop
   update public.talent_agent_schedules set last_run_id=v_run_id,next_run_at=(item->>'nextAt')::timestamptz,
     status=case when item->>'nextAt' is null then 'triggered' else 'active' end,updated_at=p_now
   where id=(item->>'id')::uuid and not id=any(signup_done);
 end loop;
 return v_run_id;
end $$;

-- The reservation the old path paused right after a run that was then cancelled: its second run has not happened.
update public.talent_agent_schedules s set status='active',target_refs=s.target_refs-'signupContactsDone',
  revision=s.revision+1,directive_revision=s.directive_revision+1,updated_at=now()
where s.schedule_key='career_check_in' and s.status='paused' and s.target_refs->>'signupContactsDone'='true'
  and exists(select 1 from public.opportunity_discovery_run r where r.id=s.last_run_id and r.status='cancelled')
  and public.career_signup_contact_runs(s.talent_id)<2;

commit;
