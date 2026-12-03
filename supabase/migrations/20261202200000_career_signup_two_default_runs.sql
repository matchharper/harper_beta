-- Someone who signed up, left without finishing and has not written to Harper gets two default runs (Shaun 12/02;
-- docs/career-agent-harness-ko.md 3.2 '가입 전에 생긴 예약').
--
-- Before this, the reservation made when the account was created ran every three days without end, and each run
-- decided again whether to email. On 2026-12-02, 244 emails had gone in a week to people who had never answered,
-- 39 of them a third or fourth one about three days after the last, and accounts more than a month old still got one.
--
-- Who: no signup completion flag, and nothing of their own in Harper's history: no signup receipt (profile_submit),
-- no chat message, email, call, reaction to an opportunity or form answer (career_signup_contact_runs). The stage of
-- their latest conversation does not matter: about 800 accounts signed up through older flows, never gave anything,
-- and sit in a chat-stage conversation (checked 2026-12-02). Accounts that submitted a profile but lack the flag
-- (about 1,640) are not in it.
--
-- 1. enqueue_career_processing: such a person's default run happens twice. The first is the one the account's
--    reservation already schedules a few hours after signup; the second comes at the reservation's interval. After
--    the second, the reservation pauses (target_refs.signupContactsDone). Each of the two runs is told which one it
--    is (signupContact on its source event), so the first does not hold back for later runs that will not come.
--    A reservation paused here is not one of the call's reservations when it decides whether today's daily batch
--    may run again.
-- 2. Their own act starts it again. A message of theirs (chat, email reply, call, reaction, form answer, signup
--    receipt) resumes the paused reservation at its interval from then. Finishing signup turns it into the periodic
--    run as before (ensure_career_check_in, which now also drops the pause marker). Stopped contact stays paused.
-- 3. Cutover: such a person whose two runs are already behind them, or who signed up more than a week ago, gets no
--    more; their active reservation pauses now. People who signed up within the week keep the runs they have left.
--
-- Every function below is replaced whole from its live definition (checked 2026-12-02: enqueue_career_processing is
-- 20261125100000's, ensure_career_check_in is 20261201130000's), changing only what is described here. Code reads
-- signupContact when it is there; applying this file is not a deploy precondition.
begin;

-- Default runs so far for someone who has not finished signing up and has not written to Harper; null for everyone
-- else. Their own act is any message of theirs except stopping a reply and onboarding status rows; the signup
-- receipt counts (submitting the form is theirs).
create or replace function public.career_signup_contact_runs(p_talent uuid)
returns integer language sql stable security invoker set search_path='' as $$
 select case
   when exists(select 1 from public.talent_setting where user_id=p_talent and is_onboarding_done is true) then null
   when exists(select 1 from public.talent_messages where user_id=p_talent and role='user'
     and coalesce(message_type,'chat') not in ('career_turn_stop','onboarding_status')) then null
   else (select count(*)::integer from public.opportunity_discovery_run where talent_id=p_talent
     and trigger_payload->'sourceEvents' @> '[{"scheduleKey":"career_check_in"}]' and status not in ('cancelled','failed'))
 end
$$;
revoke all on function public.career_signup_contact_runs(uuid) from public,anon,authenticated;
grant execute on function public.career_signup_contact_runs(uuid) to service_role;

create or replace function public.enqueue_career_processing(p_talent uuid,p_sources uuid[],p_schedules jsonb,p_now timestamptz)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_run_id uuid; s public.talent_agent_schedules; d public.career_daily_sources; item jsonb;
 events jsonb:='[]'; included uuid[]:='{}'; batch_day text; periodic_only boolean:=true; has_periodic boolean:=false;
 signup_runs integer; signup_done uuid[]:='{}'; signup_last uuid[]:='{}'; scheduled integer:=0;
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
   if signup_runs=1 then signup_last:=array_append(signup_last,s.id); end if;
   scheduled:=scheduled+1;
   if s.schedule_key='career_check_in' then has_periodic:=true; else periodic_only:=false; end if;
   events:=events||jsonb_build_array(jsonb_build_object('sourceKind','schedule','sourceId',s.id,'revision',s.directive_revision,
     'scheduleRevision',s.revision,'occurredAt',s.next_run_at,'title',s.title,'instruction',s.instruction,
     'targetRefs',s.target_refs,'timezone',s.timezone,'recurrence',s.recurrence,'intervalDays',s.interval_days,'scheduleKey',s.schedule_key)
     ||case when signup_runs is null then '{}'::jsonb else jsonb_build_object('signupContact',jsonb_build_object('run',signup_runs+1,'of',2,
       'nextAt',case when signup_runs=0 then item->>'nextAt' end)) end);
 end loop;
 -- Its two runs are behind it: the reservation pauses without a run, whatever else this call does.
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
 -- This was the second run: the reservation pauses after it.
 update public.talent_agent_schedules set status='paused',target_refs=target_refs||'{"signupContactsDone":true}',
   revision=revision+1,directive_revision=directive_revision+1,updated_at=p_now where id=any(signup_last);
 return v_run_id;
end $$;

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
   -- Its first run is a day later: the follow-up to Harper's first message (Shaun 12/01). The cadence follows it.
   if s.target_refs->>'flexibleTiming'='false' and s.status in ('active','paused') then
     update public.talent_agent_schedules set title='Harper periodic run',
       instruction='Harper''s default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up.',
       target_refs=(target_refs-'externalRecommendations'-'externalPolicyPaused'-'signupContactsDone')
         ||jsonb_build_object('periodicMandate',true,'flexibleTiming',true)
         ||case when t.status='stopped' then '{"externalPolicyPaused":true}'::jsonb else '{}'::jsonb end,
       interval_days=cadence,next_run_at=now()+interval '1 day',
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

-- Their own message resumes a reservation paused after its two runs. Security definer: the Worker writes messages
-- (harper_worker) but cannot update reservations, and this must not fail its insert.
create or replace function public.resume_career_check_in_on_their_message()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 update public.talent_agent_schedules set status='active',target_refs=target_refs-'signupContactsDone',
   next_run_at=now()+make_interval(secs=>coalesce(interval_days,3)*86400),
   revision=revision+1,directive_revision=directive_revision+1,updated_at=now()
 where talent_id=new.user_id and schedule_key='career_check_in' and status='paused'
   and target_refs->>'signupContactsDone'='true'
   and exists(select 1 from public.talent_setting where user_id=new.user_id and status is distinct from 'stopped');
 return null;
end $$;
revoke all on function public.resume_career_check_in_on_their_message() from public,anon,authenticated;
drop trigger if exists resume_career_check_in_on_their_message on public.talent_messages;
create trigger resume_career_check_in_on_their_message after insert on public.talent_messages
 for each row when (new.role='user' and coalesce(new.message_type,'chat') not in ('career_turn_stop','onboarding_status'))
 execute function public.resume_career_check_in_on_their_message();

-- Cutover (3): the runs already behind them, or a signup more than a week old.
update public.talent_agent_schedules s set status='paused',target_refs=s.target_refs||'{"signupContactsDone":true}',
  revision=s.revision+1,directive_revision=s.directive_revision+1,updated_at=now()
from (select a.id,t.created_at,public.career_signup_contact_runs(a.talent_id) runs
  from public.talent_agent_schedules a join public.talent_setting t on t.user_id=a.talent_id
  where a.schedule_key='career_check_in' and a.status='active' and t.is_onboarding_done is not true) c
where s.id=c.id and (c.runs>=2 or (c.runs is not null and c.created_at<now()-interval '7 days'));

commit;
