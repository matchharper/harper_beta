-- Harper's emails to someone who made an account and left the signup form unfinished (Shaun 12/09).
--
-- 1. ensure_career_check_in: the first of their two default runs comes at 08:30 Asia/Seoul, the first one at least an
--    hour after the account was made (usually the next morning), instead of one to three hours after signup. The
--    second follows at the reservation's interval (3 days by default), so it also goes at 08:30. Replaced whole from
--    20261202200000; nothing else changes.
-- 2. complete_career_fixed_mail_run: such a run whose person did not come through a Harper email sends a fixed email
--    and no model runs (signupMails.server.ts). The run completes here, so it still counts as one of the two
--    (career_signup_contact_runs counts runs that were not cancelled or failed), and the email's state is kept on the
--    run (coverage.fixedMail): 'sending' until it is sent, so a retry of the run sends it again under the same
--    provider key. Called again on a completed run, it only merges p_mail into that state. The runtime's record of
--    the run's reply is closed as cancel_career_background_run closes it.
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
     -- The first email to an unfinished signup goes at 08:30 Asia/Seoul, the first one at least an hour after the
     -- account was made: usually the next morning.
     ((date_trunc('day',(t.created_at+interval '1 hour') at time zone 'Asia/Seoul')+interval '8 hours 30 minutes'
       +case when ((t.created_at+interval '1 hour') at time zone 'Asia/Seoul')::time>time '08:30' then interval '1 day'
         else interval '0' end) at time zone 'Asia/Seoul'));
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

create or replace function public.complete_career_fixed_mail_run(p_run_id uuid,p_mail jsonb)
returns text language plpgsql security invoker set search_path='' as $$
declare r public.opportunity_discovery_run; s jsonb; reply text;
begin
 select * into r from public.opportunity_discovery_run where id=p_run_id and trigger_payload->>'runContract'='career_agent_v1' for update;
 if not found then return null; end if;
 if r.status='completed' and r.coverage ? 'fixedMail' then
   update public.opportunity_discovery_run set updated_at=now(),
     coverage=coverage||jsonb_build_object('fixedMail',(coverage->'fixedMail')||p_mail) where id=r.id;
   return 'completed';
 end if;
 -- Harper already ran it (or it was cancelled): no fixed email for it.
 if r.status<>'handed_off' then return case when r.status='completed' then 'completed_by_harper' else r.status end; end if;
 update public.opportunity_discovery_run set status='completed',completed_at=now(),updated_at=now(),
   coverage=coalesce(coverage,'{}')||jsonb_build_object('fixedMail',p_mail,'agentOutcome','fixed_mail') where id=r.id;
 reply:=r.trigger_payload#>>'{agentInvocation,replyId}';
 if reply is null then return 'completed'; end if;
 select state into s from public.talent_agent_runtime where conversation_id=r.conversation_id and user_id=r.talent_id for update;
 if not found then return 'completed'; end if;
 s:=s||jsonb_build_object('checkpoints',coalesce(s->'checkpoints','{}')-reply,
   'completedReplyIds',coalesce(s->'completedReplyIds','{}')||jsonb_build_object(reply,coalesce((s->>'completedSequence')::bigint,0)));
 if s#>>'{activeReply,replyId}'=reply then s:=s||'{"activeReply":null}'::jsonb; end if;
 if s#>>'{checkpoint,replyId}'=reply then s:=s-'checkpoint'; end if;
 update public.talent_agent_runtime set state=s where conversation_id=r.conversation_id;
 return 'completed';
end $$;
revoke all on function public.complete_career_fixed_mail_run(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.complete_career_fixed_mail_run(uuid,jsonb) to service_role;

commit;
