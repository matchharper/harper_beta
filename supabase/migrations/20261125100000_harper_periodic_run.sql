-- Harper's default periodic run (docs/harper-redesign/implementation-plan-ko.md E;
-- research_notes/harper-agent-redesign/README.md 6.5).
--
-- Every account gets one reservation (schedule_key career_check_in) that Harper
-- set up itself; the person did not ask for it. It was titled "External
-- opportunity discovery" and turning external recommendations off paused it,
-- which also stopped follow-ups for people in the middle of an application.
-- It is now an open mandate: Harper does what would help the person most.
-- Recommendation settings reach the run as facts. Only stopped contact pauses
-- it; test accounts stay paused through pause_test_account_schedule.
--
-- The settings pause keeps its historical marker key externalPolicyPaused. It is
-- now set only for stopped contact. write_career_schedule already removes that
-- key on an explicit pause or cancel, so an explicit pause outlives a later
-- resume of contact, as before.
--
-- Code reads both the old and the new state (delivery accepts the old
-- external_recommendations scope; follow changes reach the periodic input by
-- reading tables), so applying this file is not a deploy precondition.
begin;

create or replace function public.ensure_career_check_in(p_user_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.talent_agent_schedules; t public.talent_setting; cadence double precision; next_at timestamptz; last_sent timestamptz; pending_at timestamptz;
begin
 -- Match setting writers' lock order; concurrent signup/profile updates serialize.
 select * into t from public.talent_setting where user_id=p_user_id for update;
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':career_check_in',0));
 select * into s from public.talent_agent_schedules where talent_id=p_user_id and schedule_key='career_check_in';
 cadence:=greatest(1,coalesce(t.periodic_interval_days,3))*case when t.status='passive' then 2 else 1 end;
 if s.id is not null and t.is_onboarding_done is true then
   -- Finishing signup turns the pre-signup reservation into the periodic run.
   -- Only ensure_career_check_in writes flexibleTiming=false.
   if s.target_refs->>'flexibleTiming'='false' and s.status in ('active','paused') then
     update public.talent_agent_schedules set title='Harper periodic run',
       instruction='Harper''s default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up.',
       target_refs=(target_refs-'externalRecommendations'-'externalPolicyPaused')
         ||jsonb_build_object('periodicMandate',true,'flexibleTiming',true)
         ||case when t.status='stopped' then '{"externalPolicyPaused":true}'::jsonb else '{}'::jsonb end,
       interval_days=cadence,next_run_at=now()+make_interval(secs=>cadence*86400),
       status=case when t.status='stopped' then 'paused' else 'active' end,
       revision=revision+1,directive_revision=directive_revision+1,updated_at=now()
     where id=s.id returning * into s;
   end if;
   return to_jsonb(s);
 end if;
 if not exists(select 1 from public.talent_users where user_id=p_user_id and deleted_at is null) then return null; end if;
 if t.is_onboarding_done is not true then
   -- A frozen/claimed legacy delivery must settle before a new sender takes over.
   begin
     perform 1 from public.contact_queue where user_id=p_user_id
       and type in ('career_signup_no_profile_submit','career_profile_submitted_no_answer')
       and status in ('queued','processing','failed') for update nowait;
   exception when lock_not_available then return null;
   end;
   if exists(select 1 from public.contact_queue where user_id=p_user_id
     and type in ('career_signup_no_profile_submit','career_profile_submitted_no_answer')
     and status in ('queued','processing','failed')
     and (status='processing' or locked_by is not null or resend_email_id is not null
       or payload ? 'runtimeDelivery' or payload ? 'runtimeCopy')) then return null; end if;
   if s.id is not null then
     update public.contact_queue set status='cancelled',cancelled_at=now(),updated_at=now(),
       last_error='superseded_by_career_schedule',payload=coalesce(payload,'{}')||jsonb_build_object('careerScheduleId',s.id)
     where user_id=p_user_id and type in ('career_signup_no_profile_submit','career_profile_submitted_no_answer')
       and status in ('queued','failed');
     return to_jsonb(s);
   end if;
   select min(scheduled_at) into pending_at from public.contact_queue where user_id=p_user_id
     and type in ('career_signup_no_profile_submit','career_profile_submitted_no_answer') and status in ('queued','failed');
   select max(occurred_at) into last_sent from public.career_email_messages
     where talent_id=p_user_id and direction='outbound' and status='sent';
   next_at:=coalesce(pending_at,last_sent+make_interval(secs=>cadence*86400),
     t.created_at+make_interval(hours=>1+floor(random()*3)::int));
   -- Old accounts have no backlog of promised messages. Keep their phase.
   if next_at<=now() then
     next_at:=next_at+make_interval(secs=>(floor(extract(epoch from(now()-next_at))/(cadence*86400))+1)*cadence*86400);
   end if;
 else
   next_at:=now()+make_interval(secs=>cadence*86400);
 end if;
 insert into public.talent_agent_schedules(talent_id,schedule_key,title,instruction,target_refs,timezone,interval_days,next_run_at,status)
 values(p_user_id,'career_check_in','Harper periodic run',
   case when t.is_onboarding_done is true then
     'Harper''s default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up.'
   else
     'Harper set this up by default when the account was created, before the person finished signing up; they have not asked Harper for anything. Decide whether contacting them now would help them start with Harper, and adjust later occurrences from their response and prior contacts.'
   end,
   jsonb_build_object('periodicMandate',true,'flexibleTiming',t.is_onboarding_done is true)
     ||case when t.status='stopped' then '{"externalPolicyPaused":true}'::jsonb else '{}'::jsonb end,
   'Asia/Seoul',cadence,next_at,
   case when t.status='stopped' then 'paused' else 'active' end) returning * into s;
 if t.is_onboarding_done is not true then
   update public.contact_queue set status='cancelled',cancelled_at=now(),updated_at=now(),
     last_error='superseded_by_career_schedule',payload=coalesce(payload,'{}')||jsonb_build_object('careerScheduleId',s.id)
   where user_id=p_user_id and type in ('career_signup_no_profile_submit','career_profile_submitted_no_answer')
     and status in ('queued','failed');
 end if;
 return to_jsonb(s);
end $$;

-- Stopping contact pauses the periodic run and resuming contact restores it.
-- Recommendation settings no longer move it.
create or replace function public.sync_career_external_discovery_setting()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.status='stopped' and old.status is distinct from 'stopped' then
   update public.talent_agent_schedules set status='paused',target_refs=target_refs||'{"externalPolicyPaused":true}',
     revision=revision+1,directive_revision=directive_revision+1,updated_at=now()
   where talent_id=new.user_id and schedule_key='career_check_in' and status='active';
 elsif old.status='stopped' and new.status is distinct from 'stopped' then
   update public.talent_agent_schedules set status='active',target_refs=target_refs-'externalPolicyPaused',
     next_run_at=greatest(next_run_at,now()+make_interval(secs=>coalesce(interval_days,3)*86400)),
     revision=revision+1,directive_revision=directive_revision+1,updated_at=now()
   where talent_id=new.user_id and schedule_key='career_check_in' and status='paused'
     and target_refs->>'externalPolicyPaused'='true';
 end if;
 return new;
end $$;
drop trigger if exists sync_career_external_discovery_setting on public.talent_setting;
create trigger sync_career_external_discovery_setting after update of status on public.talent_setting
 for each row execute function public.sync_career_external_discovery_setting();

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
     and (s.schedule_key is distinct from 'career_check_in' or t.status is distinct from 'stopped')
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
     where s.talent_id=o.talent_id and s.status='active' and s.next_run_at<((p_now at time zone 'Asia/Seoul')::date+1)::timestamp at time zone 'Asia/Seoul'
       and (s.schedule_key is distinct from 'career_check_in' or t.status is distinct from 'stopped'))) order by o.talent_id),'[]') from owners o;
$$;

create or replace function public.enqueue_career_processing(p_talent uuid,p_sources uuid[],p_schedules jsonb,p_now timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_run_id uuid; s public.talent_agent_schedules; d public.career_daily_sources; item jsonb;
 events jsonb:='[]'; included uuid[]:='{}'; batch_day text; periodic_only boolean:=true; has_periodic boolean:=false;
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
   if s.schedule_key='career_check_in' then has_periodic:=true; else periodic_only:=false; end if;
   events:=events||jsonb_build_array(jsonb_build_object('sourceKind','schedule','sourceId',s.id,'revision',s.directive_revision,
     'scheduleRevision',s.revision,'occurredAt',s.next_run_at,'title',s.title,'instruction',s.instruction,
     'targetRefs',s.target_refs,'timezone',s.timezone,'recurrence',s.recurrence,'intervalDays',s.interval_days,'scheduleKey',s.schedule_key));
 end loop;
 if jsonb_array_length(events)=0 then return null; end if;
 if cardinality(included)>0 then
   batch_day:=(p_now at time zone 'Asia/Seoul')::date::text;
   -- A fixed user reservation may still run after today's batch, but it must
   -- not create another daily batch merely because more low-priority work arrived.
   if exists(select 1 from public.opportunity_discovery_run where talent_id=p_talent and trigger_payload->>'dailyBatchDate'=batch_day) then
     if jsonb_array_length(p_schedules)=0 then return null; end if;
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
     status=case when item->>'nextAt' is null then 'triggered' else 'active' end,updated_at=p_now where id=(item->>'id')::uuid;
 end loop;
 return v_run_id;
end $$;

-- The old web collector's entrypoint, kept during rollout, follows the same rule.
create or replace function public.enqueue_career_schedule_occurrence(p_id uuid,p_expected_revision bigint,p_due_at timestamptz,p_next_at timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare s public.talent_agent_schedules; v_talent uuid; v_run uuid;
begin
 select talent_id into v_talent from public.talent_agent_schedules where id=p_id;
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_talent::text||':career_processing',0));
 select * into s from public.talent_agent_schedules where id=p_id for update;
 if s.schedule_key='career_check_in' and not exists(select 1 from public.talent_setting t where t.user_id=s.talent_id
   and t.status is distinct from 'stopped') then return null; end if;
 if exists(select 1 from public.opportunity_discovery_run where talent_id=v_talent and status in ('queued','running','handed_off')
   and trigger_payload->>'runContract'='career_agent_v1') then return null; end if;
 v_run:=public.enqueue_career_schedule_occurrence_before_daily(p_id,p_expected_revision,p_due_at,p_next_at);
 if s.schedule_key='career_check_in' and v_run is not null then
   update public.opportunity_discovery_run set trigger_payload=trigger_payload||'{"contactScope":"career_periodic"}'
     where id=v_run and status='queued';
 end if;
 return v_run;
end $$;

-- Followed-company changes reach Harper's periodic run as facts. A finished
-- evaluation only consumes its follow sources; it no longer starts a run of its
-- own. The signature stays for deployed callers.
create or replace function public.complete_career_follow_evaluation(p_evaluation_id text,p_talent_id uuid,p_conversation_id uuid,p_source_events jsonb,p_role_ids jsonb,p_evidence jsonb default '{}')
returns uuid language plpgsql security invoker set search_path='' as $$
declare event jsonb;
begin
 for event in select value from jsonb_array_elements(coalesce(p_source_events,'[]')) e(value)
   where value->>'sourceKind'='company_follow'
     and exists(select 1 from public.talent_company_follow f where f.id=(value->>'sourceId')::uuid and f.talent_id=p_talent_id) loop
   perform public.finish_career_follow_source((event->>'sourceId')::uuid,(event->>'revision')::bigint,event->>'sourceKey',null,(event->>'occurredAt')::timestamptz);
 end loop;
 return null;
end $$;

-- Rows that still carry the default discovery text get the new title and mandate.
update public.talent_agent_schedules set title='Harper periodic run',
 instruction='Harper''s default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up.',
 target_refs=(target_refs-'externalRecommendations'
   -(case when target_refs->>'externalPolicyPaused'='true' then '' else 'externalPolicyPaused' end))||'{"periodicMandate":true}',
 revision=revision+1,directive_revision=directive_revision+1,updated_at=now()
where schedule_key='career_check_in'
 and instruction='Review suitable external opportunities using the current Brief, saved evaluations and contact history. Respect external recommendation settings; no generic Career check-in is requested.';

-- Text Harper rewrote for a person stays: it is Harper's record of them. So does the
-- pre-signup text. Only the title and the markers change.
update public.talent_agent_schedules set title='Harper periodic run',
 target_refs=(target_refs-'externalRecommendations'
   -(case when target_refs->>'externalPolicyPaused'='true' then '' else 'externalPolicyPaused' end))||'{"periodicMandate":true}',
 revision=revision+1,updated_at=now()
where schedule_key='career_check_in'
 and (title is distinct from 'Harper periodic run' or target_refs->>'periodicMandate' is distinct from 'true'
   or target_refs ? 'externalRecommendations' or target_refs->>'externalPolicyPaused'='false');

-- Reservations paused only because external recommendations were off resume.
-- Their next runs are spread over one cadence so they do not all wake at once.
update public.talent_agent_schedules s set status='active',target_refs=s.target_refs-'externalPolicyPaused',
 next_run_at=now()+make_interval(secs=>random()*coalesce(s.interval_days,3)*86400),
 revision=s.revision+1,directive_revision=s.directive_revision+1,updated_at=now()
from public.talent_setting t
where t.user_id=s.talent_id and s.schedule_key='career_check_in' and s.status='paused'
 and s.target_refs->>'externalPolicyPaused'='true' and t.status is distinct from 'stopped';

commit;
