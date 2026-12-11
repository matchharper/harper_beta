-- Harper's default run (career_check_in), two changes to when it is made (사용자 결정 2026-12-10).
--
-- 1. Someone who unsubscribed from Harper's own emails gets no default run. Until now the run was made and the
--    model searched and wrote; only the send was refused (background/delivery.ts). 2026-11-30~12-10: 34 such runs.
--    The reservation stays active with its time in the past, so the run comes back at the first collection after
--    they subscribe again. Stopped contact was already left out and stays so.
-- 2. A default run due within the next 24 hours can join a daily check that is going out now, so the day's news
--    and the run's finds reach them as one email (schedules/daily.ts decides; this function accepts it). Until now
--    only a reservation marked flexibleTiming that fell on the same Seoul day could join.
--
-- list_career_processing_candidates is replaced whole from 20261125100000, enqueue_career_processing from
-- 20261202211500. Lines changed are marked "2026-12-10".
begin;

create or replace function public.list_career_processing_candidates(p_now timestamptz,p_limit integer,p_after uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 with candidates as (
   select talent_id,min(available_at) due from public.career_daily_sources d
   where finished_at is null and cancelled_at is null and available_at<=p_now
     and (p_now at time zone 'Asia/Seoul')::time>='09:00'::time
     and (run_id is null or exists(select 1 from public.opportunity_discovery_run r where r.id=d.run_id and r.status in ('cancelled','failed')))
     and not exists(select 1 from public.opportunity_discovery_run r where r.talent_id=d.talent_id
       and r.trigger_payload->>'dailyBatchDate'=(p_now at time zone 'Asia/Seoul')::date::text)
   group by talent_id
   union all
   select s.talent_id,min(s.next_run_at) from public.talent_agent_schedules s
   join public.talent_setting t on t.user_id=s.talent_id
   where s.status='active' and s.next_run_at<=p_now
     -- 2026-12-10: unsubscribed, like stopped, gets no default run.
     and (s.schedule_key is distinct from 'career_check_in'
       or (t.status is distinct from 'stopped' and t.career_email_unsubscribed_at is null))
   group by s.talent_id
 ), owners as (
   select c.talent_id,min(c.due) due from candidates c join public.talent_users u on u.user_id=c.talent_id and u.deleted_at is null
   where (p_after is null or c.talent_id>p_after) and not exists(select 1 from public.opportunity_discovery_run r where r.talent_id=c.talent_id
     and r.trigger_payload->>'runContract'='career_agent_v1' and r.status in ('queued','running','handed_off'))
   group by c.talent_id order by c.talent_id limit p_limit
 ) select coalesce(jsonb_agg(jsonb_build_object('talentId',o.talent_id,
   'sources',(select coalesce(jsonb_agg(to_jsonb(d) order by available_at,id),'[]') from public.career_daily_sources d
     where d.talent_id=o.talent_id and d.finished_at is null and d.cancelled_at is null and d.available_at<=p_now
       and (d.run_id is null or exists(select 1 from public.opportunity_discovery_run r where r.id=d.run_id and r.status in ('failed','cancelled')))),
   'schedules',(select coalesce(jsonb_agg(to_jsonb(s) order by next_run_at,id),'[]') from public.talent_agent_schedules s
     join public.talent_setting t on t.user_id=s.talent_id
     where s.talent_id=o.talent_id and s.status='active'
       -- 2026-12-10: the default run is listed a day ahead, so it can join today's check.
       and (s.next_run_at<((p_now at time zone 'Asia/Seoul')::date+1)::timestamp at time zone 'Asia/Seoul'
         or (s.schedule_key='career_check_in' and s.next_run_at<=p_now+interval '24 hours'))
       and (s.schedule_key is distinct from 'career_check_in'
         or (t.status is distinct from 'stopped' and t.career_email_unsubscribed_at is null)))) order by o.talent_id),'[]') from owners o;
$$;

create or replace function public.enqueue_career_processing(p_talent uuid,p_sources uuid[],p_schedules jsonb,p_now timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_run_id uuid; s public.talent_agent_schedules; d public.career_daily_sources; item jsonb;
 events jsonb:='[]'; included uuid[]:='{}'; batch_day text; periodic_only boolean:=true; has_periodic boolean:=false;
 signup_runs integer; signup_done uuid[]:='{}'; scheduled integer:=0; skipped uuid[]:='{}';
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
   -- 2026-12-10: a default run due within a day may join a daily check made now.
   if s.next_run_at>p_now and not (
     (s.target_refs->>'flexibleTiming'='true' and (s.next_run_at at time zone 'Asia/Seoul')::date=(p_now at time zone 'Asia/Seoul')::date)
     or (s.schedule_key='career_check_in' and cardinality(included)>0 and s.next_run_at<=p_now+interval '24 hours')
   ) then return null; end if;
   -- Harper's periodic run waits only for stopped contact.
   if s.schedule_key='career_check_in' and not exists(select 1 from public.talent_setting where user_id=p_talent
     and status is distinct from 'stopped') then return null; end if;
   -- 2026-12-10: no default run for someone who unsubscribed; the rest of this call goes on without it.
   if s.schedule_key='career_check_in' and exists(select 1 from public.talent_setting where user_id=p_talent
     and career_email_unsubscribed_at is not null) then skipped:=array_append(skipped,s.id); continue; end if;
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
   where id=(item->>'id')::uuid and not id=any(signup_done) and not id=any(skipped);
 end loop;
 return v_run_id;
end $$;

commit;
