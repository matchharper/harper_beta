-- Career contact settings come down to two controls (2026-12-17).
--
-- 1. Whether Harper contacts the person first is the default periodic run: the talent_agent_schedules row with
--    schedule_key='career_check_in'. Paused or cancelled means Harper does not start contact (periodic runs, mail it
--    sends first, its own recommendations). No row yet is not off. Its interval_days is the cadence.
-- 2. Whether companies may see the profile and propose a Harper connection is talent_setting.profile_visibility;
--    'dont_share' takes the person out of company-side search, proposals and introductions.
-- talent_setting.blocked_companies stays as it is.
--
-- talent_setting.get_external_recommendation, get_internal_recommendation, recommendation_batch_size,
-- periodic_interval_days, external_search_default and career_email_unsubscribed_at are dropped. talent_setting.status
-- stays as the person's job-search status and no longer stops contact.
--
-- Before the drop, the stop choices carry over: whoever turned off Harper recommendations, set the status to
-- 'stopped' or unsubscribed from Career email has the periodic run paused through write_career_schedule (the path a
-- pause takes, recorded in talent_external_operations); whoever turned off internal recommendations gets
-- profile_visibility='dont_share'. A periodic_interval_days that differs from the run's interval_days is left
-- behind: the run's interval is the cadence.
--
-- The web app and the Worker that read or write these columns must be deployed without them first.
set local lock_timeout='2s';

-- Setting history: the snapshot and its trigger follow the remaining columns.
-- talent_setting_snapshot_v1: 20261111010000_candidate_history_tables.sql
CREATE OR REPLACE FUNCTION public.talent_setting_snapshot_v1(p_talent_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'profile_visibility', setting.profile_visibility,
    'blocked_companies', setting.blocked_companies,
    'engagement_types', setting.engagement_types,
    'is_onboarding_done', setting.is_onboarding_done,
    'preferred_locale', setting.preferred_locale,
    'status', setting.status
  )
  from public.talent_setting setting
  where setting.user_id = p_talent_id;
$function$;

drop trigger if exists talent_setting_revision_update on public.talent_setting;
-- talent_setting_revision_update: 20261111010000_candidate_history_tables.sql
create trigger talent_setting_revision_update
  after update of profile_visibility, blocked_companies, engagement_types, is_onboarding_done, preferred_locale, status
  on public.talent_setting
  for each row
  when ((old.profile_visibility, old.blocked_companies, old.engagement_types, old.is_onboarding_done,
      old.preferred_locale, old.status)
    is distinct from (new.profile_visibility, new.blocked_companies, new.engagement_types, new.is_onboarding_done,
      new.preferred_locale, new.status))
  execute function public.capture_talent_setting_revision_trigger_v1();

-- The company note on a privacy change is created again after the backfill below: moving someone who had already
-- turned off internal recommendations to 'dont_share' changes nothing a company sees.
drop trigger if exists talent_setting_close_company_intro_on_privacy on public.talent_setting;
-- close_company_intro_on_privacy_change_v1: 20261013111553_preserve_presented_candidates_and_intro_decisions.sql
CREATE OR REPLACE FUNCTION public.close_company_intro_on_privacy_change_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if (old.profile_visibility, old.blocked_companies)
      is not distinct from (new.profile_visibility, new.blocked_companies) then
    return new;
  end if;
  insert into public.talent_progress(talent_id,role_id,recommendation_id,kind,text,metadata,open_to_company,open_to_talent)
  select new.user_id, pair.role_id, pair.recommendation_id,
    'candidate_contact_preferences_changed',
    '후보자가 향후 추천·연락·공개 설정을 변경했습니다. 기존 소개와 제안의 결정은 변경되지 않았습니다.',
    jsonb_build_object('profileVisibility',new.profile_visibility,
      'existingIntroDecisionChanged',false),true,true
  from (
    select role_id,recommendation_id from public.company_intro_candidates where talent_id=new.user_id
    union
    select role_id,recommendation_id from public.talent_progress
      where talent_id=new.user_id and kind='intro_to_company' and open_to_company=true
  ) pair;
  return new;
end;
$function$;

-- The status no longer pauses or resumes the periodic run (20261125100000_harper_periodic_run.sql).
drop trigger if exists sync_career_external_discovery_setting on public.talent_setting;
drop function if exists public.sync_career_external_discovery_setting();

-- The 2026-11-04 cutover from legacy settings to schedules (20261104044947_preserve_career_schedule_cutover.sql)
-- reads the dropped settings and has nothing left to convert.
drop function if exists public.transition_career_agent_schedules(boolean, timestamptz);

-- Indexed periodic_interval_days for the legacy scheduler; nothing reads talent_setting by it now.
drop index if exists public.talent_setting_status_periodic_idx;

-- company_readable_talents_v1: 20261111040000_company_read_windows.sql
create or replace view public.company_readable_talents_v1 with (security_invoker = true) as
select talent.user_id as talent_id,
       workspace.company_workspace_id,
       (setting.is_onboarding_done is true
        and setting.profile_visibility = 'open_to_matches') as can_show_new,
       ((setting.is_onboarding_done is true
         or exists (select 1 from public.talent_experiences experience
                    where experience.talent_id = talent.user_id)
         or exists (select 1 from public.talent_educations education
                    where education.talent_id = talent.user_id))
        and setting.profile_visibility in ('open_to_matches', 'exceptional_only')) as can_consider,
       (setting.is_onboarding_done is true
        and setting.profile_visibility in ('open_to_matches', 'exceptional_only')) as can_continue_accepted
from public.talent_users talent
join public.talent_setting setting on setting.user_id = talent.user_id
cross join public.company_workspace workspace
where talent.deleted_at is null
  and not exists (
    select 1 from unnest(coalesce(setting.blocked_companies, '{}'::text[])) blocked(name)
    -- A name that is empty after the trim becomes null and matches nothing.
    where nullif(lower(regexp_replace(blocked.name,
            '^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
            '', 'g')), '')
      in (lower(regexp_replace(workspace.company_name,
            '^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
            '', 'g')),
          lower(regexp_replace(coalesce(workspace.published_name, ''),
            '^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
            '', 'g'))));

-- ensure_career_check_in: 20261210090000_career_signup_fixed_mails.sql. New reservations run every 3 days (6 for a passive search);
-- the schedule's interval is the cadence and its pause is the person's stop.
CREATE OR REPLACE FUNCTION public.ensure_career_check_in(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.talent_agent_schedules; t public.talent_setting; cadence double precision; next_at timestamptz; last_sent timestamptz; pending_at timestamptz; own_cadence double precision;
begin
 -- Match setting writers' lock order; concurrent signup/profile updates serialize.
 select * into t from public.talent_setting where user_id=p_user_id for update;
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':career_check_in',0));
 select * into s from public.talent_agent_schedules where talent_id=p_user_id and schedule_key='career_check_in';
 cadence:=3*case when t.status='passive' then 2 else 1 end;
 if s.id is not null and t.is_onboarding_done is true then
   -- Finishing signup turns the pre-signup reservation into the periodic run.
   -- Only ensure_career_check_in writes flexibleTiming=false.
   -- Its first run is a day later: the follow-up to Harper's first message (Shaun 12/01). The cadence follows it.
   if s.target_refs->>'flexibleTiming'='false' and s.status in ('active','paused') then
     -- A cadence the person set before finishing signup stays: their last change to it with a message of theirs behind it.
     select (o.request->>'interval_days')::double precision into own_cadence from public.talent_external_operations o
       where o.user_id=p_user_id and o.kind='career_schedule_mutation' and o.request->>'schedule_id'=s.id::text
         and o.request->>'source_message_id' is not null and o.request->>'interval_days' is not null
       order by o.created_at desc limit 1;
     update public.talent_agent_schedules set title='Harper periodic run',
       instruction='Harper''s default periodic run; the person did not ask for it. Do what would help this person most now. Doing nothing is also a result: the final text records why and where the next run picks up.',
       target_refs=(target_refs-'externalRecommendations'-'signupContactsDone')
         ||jsonb_build_object('periodicMandate',true,'flexibleTiming',true),
       interval_days=coalesce(own_cadence,cadence),next_run_at=now()+interval '1 day',
       -- A pause is the person's choice to stop Harper's contact and stays. The pause after the two signup runs ends here.
       status=case when s.status='paused' and not s.target_refs ? 'signupContactsDone' then 'paused' else 'active' end,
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
   jsonb_build_object('periodicMandate',true,'flexibleTiming',t.is_onboarding_done is true),
   'Asia/Seoul',cadence,next_at,'active') returning * into s;
 if t.is_onboarding_done is not true then
   update public.contact_queue set status='cancelled',cancelled_at=now(),updated_at=now(),
     last_error='superseded_by_career_schedule',payload=coalesce(payload,'{}')||jsonb_build_object('careerScheduleId',s.id)
   where user_id=p_user_id and type in ('career_signup_no_profile_submit','career_profile_submitted_no_answer')
     and status in ('queued','failed');
 end if;
 return to_jsonb(s);
end $function$;

-- enqueue_career_schedule_occurrence: 20261125100000_harper_periodic_run.sql. The reservation's own status is the gate
-- (enqueue_career_schedule_occurrence_before_daily runs only an active one).
CREATE OR REPLACE FUNCTION public.enqueue_career_schedule_occurrence(p_id uuid, p_expected_revision bigint, p_due_at timestamp with time zone, p_next_at timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.talent_agent_schedules; v_talent uuid; v_run uuid;
begin
 select talent_id into v_talent from public.talent_agent_schedules where id=p_id;
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(v_talent::text||':career_processing',0));
 select * into s from public.talent_agent_schedules where id=p_id for update;
 if exists(select 1 from public.opportunity_discovery_run where talent_id=v_talent and status in ('queued','running','handed_off')
   and trigger_payload->>'runContract'='career_agent_v1') then return null; end if;
 v_run:=public.enqueue_career_schedule_occurrence_before_daily(p_id,p_expected_revision,p_due_at,p_next_at);
 if s.schedule_key='career_check_in' and v_run is not null then
   update public.opportunity_discovery_run set trigger_payload=trigger_payload||'{"contactScope":"career_periodic"}'
     where id=v_run and status='queued';
 end if;
 return v_run;
end $function$;

-- enqueue_career_processing: 20261210220000_career_default_run_contact_rules.sql. A paused default run is not listed or
-- claimed (status<>'active' returns above); unsubscribing pauses it.
CREATE OR REPLACE FUNCTION public.enqueue_career_processing(p_talent uuid, p_sources uuid[], p_schedules jsonb, p_now timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
   -- 2026-12-10: a default run due within a day may join a daily check made now.
   if s.next_run_at>p_now and not (
     (s.target_refs->>'flexibleTiming'='true' and (s.next_run_at at time zone 'Asia/Seoul')::date=(p_now at time zone 'Asia/Seoul')::date)
     or (s.schedule_key='career_check_in' and cardinality(included)>0 and s.next_run_at<=p_now+interval '24 hours')
   ) then return null; end if;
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
end $function$;

-- list_career_processing_candidates: 20261210220000_career_default_run_contact_rules.sql
CREATE OR REPLACE FUNCTION public.list_career_processing_candidates(p_now timestamp with time zone, p_limit integer, p_after uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
         or (s.schedule_key='career_check_in' and s.next_run_at<=p_now+interval '24 hours')))) order by o.talent_id),'[]') from owners o;
$function$;

-- resume_career_check_in_on_their_message: 20261202200000_career_signup_two_default_runs.sql. A pause Harper made on its
-- own carries a marker: signupContactsDone after the two signup runs, externalPolicyPaused when the legacy scheduler
-- stopped someone who did not react. Their next message lifts either. A pause the person chose has none.
CREATE OR REPLACE FUNCTION public.resume_career_check_in_on_their_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 update public.talent_agent_schedules set status='active',target_refs=target_refs-'signupContactsDone'-'externalPolicyPaused',
   next_run_at=now()+make_interval(secs=>coalesce(interval_days,3)*86400),
   revision=revision+1,directive_revision=directive_revision+1,updated_at=now()
 where talent_id=new.user_id and schedule_key='career_check_in' and status='paused'
   and target_refs ?| array['signupContactsDone','externalPolicyPaused'];
 return null;
end $function$;

-- career_introduction_waiting_v1: 20261201130000_career_first_recs_and_intro_waiting.sql
CREATE OR REPLACE FUNCTION public.career_introduction_waiting_v1(p_rec uuid, p_talent uuid, p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select jsonb_build_object('roleId',s.role_id,'sentAt',s.sent_at)
 from (select p.role_id,min(p.created_at) sent_at from public.talent_progress p
   where p.talent_id=p_talent and p.recommendation_id=p_rec and p.kind='intro_to_company' group by p.role_id) s
 join public.company_roles r on r.role_id=s.role_id
 where public.career_closure_recommendation_current(p_rec,p_talent)
   and r.source_type='internal' and lower(btrim(coalesce(r.status,''))) in ('active','top_priority','paused')
   and not coalesce(r.is_expired,false) and (r.expires_at is null or r.expires_at>p_now)
   and lower(btrim(coalesce(r.information->>'testOnly','false'))) not in ('true','1','yes','on')
   and not exists(select 1 from public.talent_agent_schedules p where p.talent_id=p_talent and p.schedule_key='career_check_in' and p.status in ('paused','cancelled'))
   and not exists(select 1 from public.talent_progress o where o.talent_id=p_talent and o.role_id=s.role_id
     and o.kind='org_stage_change' and o.created_at>s.sent_at)
 order by s.sent_at limit 1
$function$;

-- career_discovery_event_current_v1: 20261113153813_career_discovery_delivery.sql
CREATE OR REPLACE FUNCTION public.career_discovery_event_current_v1(p_user uuid, p_event jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select exists(select 1 from talent_agent_schedules s join talent_users u on u.user_id=s.talent_id
  where s.id::text=p_event->>'sourceId' and s.talent_id=p_user and s.status='active'
   and s.directive_revision::text=p_event->>'revision' and s.target_refs ? 'discovery' and u.deleted_at is null
   and not exists(select 1 from public.talent_agent_schedules p where p.talent_id=s.talent_id and p.schedule_key='career_check_in' and p.status in ('paused','cancelled'))
   and not exists(select 1 from jsonb_array_elements(coalesce(p_event->'resourceRefs','[]')) r
     where not career_resource_available_v1(p_user,r))
   and not exists(select 1 from jsonb_array_elements(coalesce(s.target_refs->'discovery'->'context_refs','[]')||coalesce(s.target_refs->'discovery'->'source_refs','[]')) r
     where not career_resource_available_v1(p_user,r))
   and not exists(select 1 from jsonb_array_elements(coalesce(p_event->'resourceRefs','[]')) r
     left join career_resource_index h on h.scope='public' and h.resource_kind=r->>'kind' and h.resource_id=r->>'id' and h.chunk_key='@source'
     where h.source_revision is distinct from r->>'revision'))
$function$;

-- count_crm_email_broadcast_recipients: 20261125090000_crm_broadcast_newest_account_per_email.sql
CREATE OR REPLACE FUNCTION public.count_crm_email_broadcast_recipients(p_preferred_locale text DEFAULT NULL::text, p_onboarding_done_only boolean DEFAULT true)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select count(*)::bigint
  from public.talent_users talent
  join public.talent_setting setting
    on setting.user_id = talent.user_id
  join (
    select distinct on (lower(btrim(newest.email))) newest.user_id
    from public.talent_users newest
    where newest.deleted_at is null
      and nullif(btrim(coalesce(newest.email, '')), '') is not null
    order by lower(btrim(newest.email)), newest.created_at desc, newest.user_id desc
  ) newest_account
    on newest_account.user_id = talent.user_id
  where talent.deleted_at is null
    and nullif(btrim(coalesce(talent.email, '')), '') is not null
    and talent.email ~* '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'
    and not exists (
      select 1 from public.talent_agent_schedules periodic
      where periodic.talent_id = talent.user_id and periodic.schedule_key = 'career_check_in'
        and periodic.status in ('paused', 'cancelled')
    )
    and setting.crm_broadcast_unsubscribed_at is null
    and (
      nullif(btrim(coalesce(p_preferred_locale, '')), '') is null
      or lower(setting.preferred_locale) = lower(btrim(p_preferred_locale))
    )
    and (
      not coalesce(p_onboarding_done_only, true)
      or setting.is_onboarding_done is true
    );
$function$;

-- queue_crm_email_broadcast: 20261125120000_crm_broadcast_sender.sql
CREATE OR REPLACE FUNCTION public.queue_crm_email_broadcast(p_broadcast_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  broadcast public.crm_email_broadcasts%rowtype;
  inserted_count bigint := 0;
begin
  select * into broadcast
  from public.crm_email_broadcasts
  where id = p_broadcast_id
  for update;

  if not found then
    raise exception 'CRM broadcast not found';
  end if;
  if broadcast.status <> 'draft' then
    raise exception 'Only draft broadcasts can be queued';
  end if;

  insert into public.contact_queue (
    user_id,
    type,
    status,
    scheduled_at,
    payload
  )
  select
    talent.user_id,
    'crm_broadcast',
    'queued',
    greatest(
      coalesce(broadcast.scheduled_at, timezone('utc', now())),
      timezone('utc', now())
    ),
    jsonb_build_object(
      'crmBroadcastId', broadcast.id,
      'subject', broadcast.subject,
      'htmlBody', broadcast.html_content,
      'to', lower(btrim(talent.email)),
      'locale', lower(setting.preferred_locale),
      'from', nullif(btrim(coalesce(broadcast.from_email, '')), '')
    )
  from public.talent_users talent
  join public.talent_setting setting
    on setting.user_id = talent.user_id
  join (
    select distinct on (lower(btrim(newest.email))) newest.user_id
    from public.talent_users newest
    where newest.deleted_at is null
      and nullif(btrim(coalesce(newest.email, '')), '') is not null
    order by lower(btrim(newest.email)), newest.created_at desc, newest.user_id desc
  ) newest_account
    on newest_account.user_id = talent.user_id
  where talent.deleted_at is null
    and nullif(btrim(coalesce(talent.email, '')), '') is not null
    and talent.email ~* '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'
    and not exists (
      select 1 from public.talent_agent_schedules periodic
      where periodic.talent_id = talent.user_id and periodic.schedule_key = 'career_check_in'
        and periodic.status in ('paused', 'cancelled')
    )
    and setting.crm_broadcast_unsubscribed_at is null
    and (
      broadcast.recipient_preferred_locale is null
      or lower(setting.preferred_locale) = broadcast.recipient_preferred_locale
    )
    and (
      not broadcast.recipient_onboarding_done_only
      or setting.is_onboarding_done is true
    )
  on conflict do nothing;

  get diagnostics inserted_count = row_count;

  update public.crm_email_broadcasts
  set
    status = case when inserted_count = 0 then 'completed' else 'queued' end,
    queued_at = timezone('utc', now()),
    completed_at = case
      when inserted_count = 0 then timezone('utc', now())
      else null
    end,
    updated_at = timezone('utc', now())
  where id = broadcast.id;

  return inserted_count;
end;
$function$;

-- enqueue_career_job_posting_discovery_run: production schema before supabase/migrations (no migration defines it).
-- The person asked for this search in their conversation; Harper's periodic run does not gate an answer.
CREATE OR REPLACE FUNCTION public.enqueue_career_job_posting_discovery_run(p_talent_id uuid, p_conversation_id uuid, p_dedupe_key text, p_fingerprint text, p_target_recommendation_count integer, p_trigger_payload jsonb, p_settings_snapshot jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_stale_before timestamptz := now() - interval '2 hours';
  v_existing public.opportunity_discovery_run%rowtype;
  v_blocker public.opportunity_discovery_run%rowtype;
  v_replaced public.opportunity_discovery_run%rowtype;
  v_inserted public.opportunity_discovery_run%rowtype;
  v_blocker_payload jsonb;
  v_is_stale boolean;
  v_source_id text;
begin
  if p_talent_id is null then
    raise exception using errcode = '22023', message = 'career_search_talent_required';
  end if;
  if p_conversation_id is null then
    raise exception using errcode = '22023', message = 'career_search_conversation_required';
  end if;
  if coalesce(btrim(p_dedupe_key), '') = '' then
    raise exception using errcode = '22023', message = 'career_search_dedupe_key_required';
  end if;
  if coalesce(btrim(p_fingerprint), '') = '' then
    raise exception using errcode = '22023', message = 'career_search_fingerprint_required';
  end if;
  if p_target_recommendation_count is null
     or p_target_recommendation_count < 1 then
    raise exception using errcode = '22023', message = 'career_search_target_out_of_range';
  end if;
  if jsonb_typeof(p_trigger_payload) is distinct from 'object'
     or jsonb_typeof(p_trigger_payload->'request') is distinct from 'object'
     or jsonb_typeof(coalesce(p_settings_snapshot, '{}'::jsonb)) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'career_search_json_payload_invalid';
  end if;

  v_source_id := nullif(btrim(p_trigger_payload#>>'{request,sourceId}'), '');
  if coalesce(p_trigger_payload->>'runContract', '') <> 'career_chat_external_search_v1'
     or coalesce(p_trigger_payload->>'actionScope', '') <> 'external_only'
     or coalesce(p_trigger_payload->>'source', '') <> 'recommend_job_postings'
     or coalesce(p_trigger_payload->>'locksConversationInput', '') <> 'false'
     or coalesce(p_trigger_payload#>>'{request,invocationKind}', '') <> 'direct_user_request'
     or coalesce(p_trigger_payload#>>'{request,sourceKind}', '') not in ('user_message', 'assistant_turn')
     or v_source_id is null
     or coalesce(p_trigger_payload#>>'{request,text}', '') = ''
     or coalesce(p_trigger_payload#>>'{request,fingerprint}', '') <> p_fingerprint
     or coalesce(p_trigger_payload#>>'{request,maxResults}', '') <> p_target_recommendation_count::text then
    raise exception using errcode = '22023', message = 'career_search_payload_invalid';
  end if;

  if p_dedupe_key <> 'career_recommend_job_postings:' || p_talent_id::text || ':' || v_source_id then
    raise exception using errcode = '22023', message = 'career_search_dedupe_key_invalid';
  end if;

  perform 1
  from public.talent_users
  where user_id = p_talent_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'career_search_talent_not_found';
  end if;

  perform 1
  from public.talent_conversations
  where id = p_conversation_id
    and user_id = p_talent_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'career_search_conversation_not_found';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('opportunity_discovery_run:' || p_talent_id::text, 0)
  );

  select * into v_existing
  from public.opportunity_discovery_run
  where dedupe_key = p_dedupe_key
    and talent_id = p_talent_id
  order by created_at asc, id asc
  limit 1
  for update;

  if found then
    if v_existing.status in ('queued', 'running') then
      v_is_stale := case
        when v_existing.status = 'queued' then v_existing.created_at < v_stale_before
        when v_existing.lease_heartbeat_at is not null then
          v_existing.lease_heartbeat_at < v_stale_before
          or coalesce(
            v_existing.last_progress_at,
            v_existing.started_at,
            v_existing.updated_at,
            v_existing.created_at
          ) < v_stale_before
        else greatest(
          coalesce(v_existing.updated_at, '-infinity'::timestamptz),
          coalesce(v_existing.started_at, '-infinity'::timestamptz),
          v_existing.created_at
        ) < v_stale_before
      end;

      if v_is_stale then
        update public.opportunity_discovery_run
        set
          status = 'failed',
          completed_at = v_now,
          updated_at = v_now,
          lease_token = null,
          error_message = 'Opportunity search stopped after its progress lease expired.',
          coverage = coalesce(coverage, '{}'::jsonb) || jsonb_build_object(
            'failureKind', 'stale_timeout',
            'terminationReason', case
              when v_existing.status = 'queued' then 'not_claimed'
              when v_existing.lease_heartbeat_at is not null
                   and v_existing.lease_heartbeat_at < v_stale_before then 'no_heartbeat'
              else 'no_progress'
            end,
            'previousStatus', v_existing.status,
            'recoveredAt', v_now
          )
        where id = v_existing.id
          and status = v_existing.status
        returning * into v_existing;
      end if;
    end if;

    return jsonb_build_object(
      'outcome', 'deduplicated',
      'status_run', to_jsonb(v_existing)
    );
  end if;

  loop
    v_blocker := null;

    select * into v_blocker
    from public.opportunity_discovery_run run
    where run.talent_id = p_talent_id
      and run.status in ('queued', 'running')
    order by
      case when run.status = 'running' then 0 else 1 end,
      case
        when run.trigger = 'conversation_completed' then 0
        when run.trigger_payload->>'runContract' = 'career_chat_external_search_v1' then 1
        when run.trigger in (
          'immediate_opportunity_requested',
          'all_batch_feedback_submitted',
          'preference_became_more_active'
        ) then 2
        when run.trigger = 'periodic_refresh_due' then 3
        else 4
      end,
      run.created_at asc,
      run.id asc
    limit 1
    for update;

    exit when not found;

    v_is_stale := case
      when v_blocker.status = 'queued' then v_blocker.created_at < v_stale_before
      when v_blocker.lease_heartbeat_at is not null then
        v_blocker.lease_heartbeat_at < v_stale_before
        or coalesce(
          v_blocker.last_progress_at,
          v_blocker.started_at,
          v_blocker.updated_at,
          v_blocker.created_at
        ) < v_stale_before
      else greatest(
        coalesce(v_blocker.updated_at, '-infinity'::timestamptz),
        coalesce(v_blocker.started_at, '-infinity'::timestamptz),
        v_blocker.created_at
      ) < v_stale_before
    end;

    if v_is_stale then
      if v_replaced.id is null then
        v_replaced := v_blocker;
      end if;

      update public.opportunity_discovery_run
      set
        status = 'failed',
        completed_at = v_now,
        updated_at = v_now,
        lease_token = null,
        error_message = 'Opportunity search stopped after its progress lease expired.',
        coverage = coalesce(coverage, '{}'::jsonb) || jsonb_build_object(
          'failureKind', 'stale_timeout',
          'terminationReason', case
            when v_blocker.status = 'queued' then 'not_claimed'
            when v_blocker.lease_heartbeat_at is not null
                 and v_blocker.lease_heartbeat_at < v_stale_before then 'no_heartbeat'
            else 'no_progress'
          end,
          'previousStatus', v_blocker.status,
          'recoveredAt', v_now
        )
      where id = v_blocker.id
        and status = v_blocker.status;
    else
      v_blocker_payload := coalesce(v_blocker.trigger_payload, '{}'::jsonb);

      return jsonb_build_object(
        'outcome', case
          when v_blocker_payload#>>'{request,fingerprint}' = p_fingerprint
            then 'active_same_request'
          else 'active_different_request'
        end,
        'status_run', to_jsonb(v_blocker),
        'blocking_run', to_jsonb(v_blocker)
      );
    end if;
  end loop;

  insert into public.opportunity_discovery_run (
    conversation_id,
    dedupe_key,
    run_mode,
    settings_snapshot,
    status,
    talent_id,
    target_recommendation_count,
    trigger,
    trigger_payload
  ) values (
    p_conversation_id,
    p_dedupe_key,
    'immediate',
    coalesce(p_settings_snapshot, '{}'::jsonb),
    'queued',
    p_talent_id,
    p_target_recommendation_count,
    'immediate_opportunity_requested',
    p_trigger_payload
  )
  returning * into v_inserted;

  return jsonb_build_object(
    'outcome', case when v_replaced.id is null then 'queued' else 'stale_replaced' end,
    'status_run', to_jsonb(v_inserted),
    'replaced_run', case
      when v_replaced.id is null then null
      else to_jsonb(v_replaced)
    end
  );
end;
$function$;

-- complete_external_recommendation_run: 20261118110000_career_stop_using_external_roles_enabled.sql. Web and worker runs answer
-- the person's request; the first search after signup checks the periodic run before it starts (firstSearch.ts).
CREATE OR REPLACE FUNCTION public.complete_external_recommendation_run(p_run_id uuid, p_rows jsonb, p_lease_token uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r public.external_recommendation_runs; result jsonb; ids uuid[];
begin
  select * into strict r from public.external_recommendation_runs where id=p_run_id for update;
  -- Serialize concurrent daily/manual saves for this talent, not just this run.
  perform 1 from public.talent_setting where user_id=r.talent_id for update;
  if r.status='completed' then
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'role_id',role_id)),'[]'::jsonb) into result
      from public.talent_opportunity_recommendation where external_experiment_run_id=p_run_id;
    return result;
  end if;
  if r.surface='daily' and (r.lease_token is distinct from p_lease_token or r.lease_expires_at<=now()) then raise exception 'Daily search lease lost'; end if;
  if r.surface='daily' and r.day_key is distinct from (now() at time zone r.time_zone)::date then
    update public.external_recommendation_runs set status='skipped',finished_at=now() where id=r.id;
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>20 then raise exception 'Invalid recommendation list'; end if;
  with inserted as (
    insert into public.talent_opportunity_recommendation
      (talent_id,role_id,kind,opportunity_type,rank,score,fit_summary,fit_reasons,tradeoffs,evidence,external_experiment_run_id)
    select r.talent_id,cr.role_id,'recommend_job_postings','external_jd',(x->>'rank')::int,(x->>'score')::real,
      x->>'fit_summary',coalesce(x->'fit_reasons','[]'::jsonb),coalesce(x->'tradeoffs','[]'::jsonb),coalesce(x->'evidence','[]'::jsonb),r.id
    from jsonb_array_elements(p_rows) x
    join public.company_roles cr on cr.role_id=(x->>'role_id')::uuid
    join public.company_workspace cw on cw.company_workspace_id=cr.company_workspace_id
    left join public.company_db cd on cd.id=cw.company_db_id
    join public.talent_setting s on s.user_id=r.talent_id
    join public.talent_users u on u.user_id=r.talent_id and u.deleted_at is null
    where cr.source_type='external' and coalesce(cr.is_expired,false)=false
      and (cr.expires_at is null or cr.expires_at>now()) and cr.status not in ('closed','expired','inactive','archived','ended')
      and coalesce(cr.source_provider,'')<>'user_submitted'
      and lower(coalesce(cr.information->>'testOnly','false'))<>'true'
      and (r.surface<>'daily' or s.is_onboarding_done=true)
      and not exists (select 1 from unnest(s.blocked_companies) b where (nullif(btrim(b),'') is not null and (cw.company_name ilike '%'||btrim(b)||'%' or cd.name ilike '%'||btrim(b)||'%' or b=cw.company_workspace_id::text)))
      and not exists (select 1 from public.talent_opportunity_recommendation t where t.talent_id=r.talent_id and t.opportunity_type='external_jd' and (t.role_id=cr.role_id or exists (select 1 from public.company_roles prev where prev.role_id=t.role_id and prev.company_workspace_id=cr.company_workspace_id and lower(btrim(prev.name))=lower(btrim(cr.name)))))
    returning id,role_id
  ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'role_id',role_id)),'[]'::jsonb),coalesce(array_agg(role_id),'{}'::uuid[]) into result,ids from inserted;
  update public.external_recommendation_runs set status='completed',finished_at=now(),role_ids=ids where id=r.id;
  return result;
end $function$;

-- read_career_follow_scan: 20261105060000_behavior_company_boundary.sql
CREATE OR REPLACE FUNCTION public.read_career_follow_scan(p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with follows as materialized (
   select f.* from public.talent_company_follow f join public.talent_users t on t.user_id=f.talent_id and t.deleted_at is null
   where f.unfollowed_at is null order by coalesce((f.scan_state->>'checkedAt')::timestamptz,'epoch'::timestamptz),f.id limit p_limit
 ), owners as materialized (
   select t.user_id,md5(jsonb_build_object('profile',jsonb_build_array(t.name,t.headline,t.bio,t.location,t.current_location),
     'experience',(select jsonb_agg(to_jsonb(e) order by e.id) from public.talent_experiences e where e.talent_id=t.user_id),
     'education',(select jsonb_agg(to_jsonb(e) order by e.id) from public.talent_educations e where e.talent_id=t.user_id),
     'extras',(select e.content from public.talent_extras e where e.talent_id=t.user_id),
     'context',(select jsonb_agg(jsonb_build_array(c.ref,c.revision,c.collection) order by c.ref) from public.talent_contexts c where c.talent_id=t.user_id and c.deleted_at is null),
     'behaviorSource',(select max(b.id) from public.talent_behavior_context_changes b where b.talent_id=t.user_id),
     'settings',(select jsonb_build_array(s.profile_visibility,s.blocked_companies) from public.talent_setting s where s.user_id=t.user_id)
   )::text) as fingerprint from public.talent_users t where t.user_id in(select talent_id from follows)
 ), workspaces as materialized (
   select w.company_workspace_id,w.company_db_id from public.company_workspace w
   where exists(select 1 from follows f where (f.scope='company' and f.company_db_id=w.company_db_id) or (f.scope='workspace' and f.company_workspace_id=w.company_workspace_id))
 ), roles as materialized (
   select r.role_id,r.company_workspace_id,r.source_type,r.name,md5(jsonb_build_object('role',to_jsonb(r),
     'brief',case when r.source_type='internal' then public.company_role_search_brief_version_v1(r.role_id)::text else null end,
     'company',(select jsonb_build_array(w.company_description,w.brief,w.pitch) from public.company_workspace w where w.company_workspace_id=r.company_workspace_id)
   )::text) as fingerprint from public.company_roles r join workspaces w using(company_workspace_id)
   where r.status='active' and not coalesce(r.is_expired,false) and (r.expires_at is null or r.expires_at>now())
   and coalesce(lower(btrim(r.information->>'testOnly')),'') not in ('true','1','yes','on')
 )
 select coalesce(jsonb_agg(to_jsonb(f)||jsonb_build_object('candidateFingerprint',o.fingerprint,
   'externalEnabled',not exists(select 1 from public.talent_agent_schedules p where p.talent_id=f.talent_id and p.schedule_key='career_check_in' and p.status in ('paused','cancelled')),
   'internalEnabled',(select coalesce(s.profile_visibility,'')<>'dont_share' from public.talent_setting s where s.user_id=f.talent_id),'roles',
   coalesce((select jsonb_agg(jsonb_build_object('roleId',r.role_id,'workspaceId',r.company_workspace_id,'sourceType',r.source_type,'name',r.name,'fingerprint',r.fingerprint) order by r.role_id)
     from roles r join workspaces w using(company_workspace_id) where (f.scope='company' and w.company_db_id=f.company_db_id) or (f.scope='workspace' and w.company_workspace_id=f.company_workspace_id)),'[]'::jsonb))), '[]'::jsonb)
 from follows f join owners o on o.user_id=f.talent_id
$function$;

-- accepted_role_pair_is_available_v1: 20261023102919_scheduled_agentic_matching.sql, as patched by 20261103125705_internal_role_agent_introductions.sql
CREATE OR REPLACE FUNCTION public.accepted_role_pair_is_available_v1(p_recommendation_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.talent_opportunity_recommendation rec
    join public.company_roles role on role.role_id=rec.role_id
    join public.company_internal_roles internal_role on internal_role.role_id=role.role_id
    join public.company_workspace workspace on workspace.company_workspace_id=role.company_workspace_id
    join public.talent_users talent on talent.user_id=rec.talent_id
    join public.talent_setting setting on setting.user_id=rec.talent_id
    where rec.agent_introduction_root_id is null and rec.id=p_recommendation_id and rec.feedback='like' and rec.saved_stage='connected'
      and coalesce(rec.opportunity_type,'') <> 'intro_request'
      and public.current_talent_recommendation_id_v1(rec.id)=rec.id
      and role.source_type='internal' and role.status='active' and not coalesce(role.is_expired,false)
      and (role.expires_at is null or role.expires_at>now())
      and coalesce(lower(btrim(role.information->>'testOnly')),'') not in ('true','1','yes','on')
      and public.role_matching_slot_type_v1(role.role_id,now()) in ('free','paid')
      and talent.deleted_at is null and setting.is_onboarding_done is true
      and setting.profile_visibility in ('open_to_matches','exceptional_only')
      and not exists (select 1 from unnest(coalesce(setting.blocked_companies,'{}'::text[])) blocked(name)
        where lower(btrim(blocked.name)) in (lower(btrim(workspace.company_name)),lower(btrim(coalesce(workspace.published_name,'')))))
      and not exists (select 1 from public.talent_opportunity_recommendation newer
        where newer.talent_id=rec.talent_id and newer.role_id=rec.role_id
          and (newer.created_at,newer.id)>(rec.created_at,rec.id))
      and not exists (select 1 from public.company_intro_candidates intro
        where intro.talent_id=rec.talent_id and intro.role_id=rec.role_id)
      and not exists (select 1 from public.talent_opportunity_tag tag
        where tag.talent_id=rec.talent_id and tag.opportunity_id=rec.role_id
          and (tag.tag in ('내부:연결대기','내부:연결됨','내부:최종오퍼','내부:프로세스중단','내부:거절','내부:아카이브')
            or tag.tag like '내부단계:%'))
      and not exists (select 1 from public.talent_progress progress
        where progress.talent_id=rec.talent_id and progress.role_id=rec.role_id
          and progress.kind='intro_to_company'
          and (progress.metadata->>'slackSent'='true' or progress.metadata->>'deliveryStatus' in ('pending','sent')))
      and not exists (select 1 from public.talent_opportunity_matching_review review
        join public.talent_opportunity_fit fit on fit.talent_id=review.talent_id and fit.opportunity_id=review.opportunity_id
        where review.recommendation_id=rec.id and review.decision='reject' and review.closed_at is null
          and review.evaluation_ref is null and fit.expires_at>now() and review.input_fingerprint=fit.input_fingerprint)
      and not exists(select 1 from public.talent_opportunity_matching_review review
        where review.recommendation_id=rec.id and review.decision='reject' and review.closed_at is null
          and review.evaluation_ref->>'inputContractVersion'='worker_behavior_v1'
          and review.evaluation_ref->>'briefVersion'=public.company_role_search_brief_version_v1(rec.role_id)
          and review.evaluation_ref->>'talentSourceFingerprint'=public.scheduled_talent_source_fingerprint_v1(rec.talent_id)
          and review.evaluation_ref->>'companyMemoryFingerprint'=public.scheduled_company_memory_fingerprint_v1(rec.role_id))
  );
$function$;

-- career_company_intro_is_current: 20261106084304_career_company_intro_agent.sql
CREATE OR REPLACE FUNCTION public.career_company_intro_is_current(p_run uuid, p_talent uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(
  select 1 from public.company_intro_candidates i
  join public.opportunity_discovery_run run on run.id=i.delivery_run_id and run.talent_id=i.talent_id
  join public.talent_opportunity_recommendation rec on rec.id=i.recommendation_id
    and rec.talent_id=i.talent_id and rec.role_id=i.role_id and rec.discovery_run_id=run.id
    and rec.opportunity_type='intro_request'
  join public.company_roles r on r.role_id=i.role_id and r.company_workspace_id=i.company_workspace_id
  join public.company_workspace w on w.company_workspace_id=i.company_workspace_id
  join public.talent_users t on t.user_id=i.talent_id and t.deleted_at is null
  join public.talent_setting s on s.user_id=i.talent_id
  where run.id=p_run and i.talent_id=p_talent and i.status='awaiting_talent'
    and run.trigger_payload->>'runContract'='career_agent_v1'
    and run.trigger_payload->>'companyIntroCandidateId'=i.id::text
    and exists(select 1 from jsonb_array_elements(run.trigger_payload->'sourceEvents') e
      where e->>'sourceKind'='company_intro' and e->>'sourceId'=i.id::text and (e->>'revision')::bigint=i.revision)
    and s.is_onboarding_done is true and lower(btrim(s.profile_visibility))='open_to_matches'
    and r.source_type='internal' and r.status in ('active','paused','top_priority')
    and not coalesce(r.is_expired,false) and (r.expires_at is null or r.expires_at>now())
    and public.company_intro_role_allows_talent_v1(r.information,i.talent_id)
    and (i.next_stage_id is null or exists(select 1 from public.ops_matching_role_stages stage where stage.id=i.next_stage_id and stage.role_id=i.role_id))
    and not exists(select 1 from unnest(coalesce(s.blocked_companies,'{}'::text[])) blocked(name)
      where lower(btrim(blocked.name)) in (lower(btrim(w.company_name)),lower(btrim(coalesce(w.published_name,''))),i.company_workspace_id::text))
 );
$function$;

-- career_daily_source_current: 20261201130000_career_first_recs_and_intro_waiting.sql
CREATE OR REPLACE FUNCTION public.career_daily_source_current(p_id uuid, p_talent uuid, p_now timestamp with time zone DEFAULT now(), p_run_id uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare s public.career_daily_sources; f public.company_talent_followups; authority jsonb;
begin
 select * into s from public.career_daily_sources where id=p_id and talent_id=p_talent;
 if not found or s.cancelled_at is not null or (p_run_id is not null and s.run_id is distinct from p_run_id) then return false; end if;
 if not exists(select 1 from public.talent_users where user_id=p_talent and deleted_at is null) then return false; end if;
 -- The invocation must be able to resume after its own delivery. This is an
 -- owned effect, not a concurrent cancellation of its input.
 if s.source_kind in ('process_closure','role_closure') and exists(
   select 1 from public.talent_opportunity_recommendation r join public.talent_progress p on p.recommendation_id=r.id
   where r.id=(s.event->>'recommendationId')::uuid and r.talent_id=p_talent and r.saved_stage='closed'
     and p.kind='internal_process_stopped_notified' and p.metadata->>'discoveryRunId'=s.run_id::text) then return true; end if;
 if s.source_kind='process_closure' then
   return (public.career_closure_recommendation_current((s.event->>'recommendationId')::uuid,p_talent)
       or public.career_closure_closed_after_decision_v1((s.event->>'recommendationId')::uuid,p_talent,s.available_at))
     and exists(select 1 from public.talent_progress p where p.id=s.source_id::uuid
       and p.metadata->>'notifyCandidateOnClosure' is distinct from 'false'
       and not exists(select 1 from public.talent_progress later where later.talent_id=p_talent
         and later.role_id=p.role_id and later.kind='org_stage_change' and later.created_at>p.created_at));
 elsif s.source_kind='role_closure' then
   return (public.career_closure_recommendation_current((s.event->>'recommendationId')::uuid,p_talent)
       or public.career_closure_closed_after_decision_v1((s.event->>'recommendationId')::uuid,p_talent,s.available_at))
     and exists(select 1 from public.company_roles r where r.role_id=s.source_id::uuid and r.status in ('ended','deleted'))
     and exists(select 1 from public.talent_opportunity_recommendation r where r.id=(s.event->>'recommendationId')::uuid
       and coalesce(r.processed_stage,'') not in ('final_offer','process_stopped','archived','rejected'));
 elsif s.source_kind='talent_selection' then
   return exists(select 1 from public.talent_opportunity_matching_review m
     join public.company_roles r on r.role_id=m.opportunity_id
     join public.talent_setting t on t.user_id=m.talent_id
     where m.id=s.source_id::uuid and m.talent_id=p_talent and m.decision in ('candidate_first','both')
       and (m.discovery_run_id is null or m.discovery_run_id=s.run_id)
       and r.source_type='internal' and m.closed_at is null and (m.recommendation_id is null or exists(select 1 from public.talent_opportunity_recommendation rec
         join public.opportunity_discovery_run run on run.id=s.run_id
         where rec.id=m.recommendation_id and rec.kind='career_agent' and rec.created_at>=run.created_at)) and r.status='active' and not coalesce(r.is_expired,false)
       and (r.expires_at is null or r.expires_at>p_now)
       and lower(btrim(coalesce(r.information->>'testOnly','false'))) not in ('true','1','yes','on')
       and t.profile_visibility is distinct from 'dont_share'
       and not exists(select 1 from unnest(coalesce(t.blocked_companies,'{}')) blocked
         join public.company_workspace w on w.company_workspace_id=r.company_workspace_id
         where lower(btrim(blocked)) in (lower(btrim(w.company_name)),lower(btrim(w.published_name)),lower(w.company_workspace_id::text))));
 elsif s.source_kind='appointment' then
   return exists(select 1 from public.meeting_schedules m where m.id=s.source_id::uuid and m.talent_id=p_talent
     and m.version>=s.source_revision::bigint and m.status='confirmed'
     and (m.confirmed_start_at>p_now or (m.confirmed_start_at is null
       and m.source_refs->>'calendarDate'>=(p_now at time zone 'Asia/Seoul')::date::text)));
 elsif s.source_kind='company_followup' then
   select * into f from public.company_talent_followups where id=s.source_id::uuid and talent_id=p_talent;
   if not found or f.revision::text<>s.source_revision then return false; end if;
   if f.status='delivered' and f.delivery_run_id=s.run_id then return true; end if;
   if f.status<>'pending' then return false; end if;
   authority:=public.company_followup_source_v1(f.source_kind,f.source_id);
   return coalesce((authority->>'active')::boolean,false) and authority->>'originalSentAt' is not null;
 elsif s.source_kind='content_opened' then
   return exists(select 1 from public.career_content_suggestions c where c.id=s.source_id::uuid and c.user_id=p_talent
     and c.status='opened' and c.expires_at>p_now and (c.starts_at is null or c.starts_at>p_now));
 elsif s.source_kind='introduction_waiting' then
   -- Still waiting; the 3rd-day point gives way to the 7th-day one, and nothing is told from the 15th day on
   -- (Korean calendar days after the introduction reached the company).
   return public.career_introduction_waiting_v1((s.event->>'recommendationId')::uuid,p_talent,p_now) is not null
     and (s.source_revision='7' or (p_now at time zone 'Asia/Seoul')::date
       <(((s.event->>'sentAt')::timestamptz) at time zone 'Asia/Seoul')::date+7)
     and (p_now at time zone 'Asia/Seoul')::date<(((s.event->>'sentAt')::timestamptz) at time zone 'Asia/Seoul')::date+15;
 end if;
 return false;
end $function$;

-- career_internal_selection_available_v1: 20261106075023_career_selected_internal_opportunities.sql
CREATE OR REPLACE FUNCTION public.career_internal_selection_available_v1(p_talent uuid, p_selection uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.talent_opportunity_matching_review m
 join public.company_roles r on r.role_id=m.opportunity_id
 join public.company_internal_roles i on i.role_id=r.role_id
 join public.company_workspace w on w.company_workspace_id=r.company_workspace_id
 join public.company_first_search_runs run on run.id=m.run_id and run.company_workspace_id=r.company_workspace_id
 join public.talent_users u on u.user_id=m.talent_id and u.deleted_at is null
 join public.talent_setting t on t.user_id=m.talent_id
 where m.id=p_selection and m.talent_id=p_talent and m.decision in ('candidate_first','both')
   and m.closed_at is null and m.recommendation_id is null and coalesce(m.not_before,now())<=now()
   and r.source_type='internal' and r.status='active' and not coalesce(r.is_expired,false)
   and (r.expires_at is null or r.expires_at>now())
   and (lower(btrim(coalesce(r.information->>'testOnly','false'))) not in ('true','1','yes','on')
     or (nullif(r.information->>'testFixture','') is not null and coalesce(r.information->'testTalentIds','[]') ? p_talent::text))
   and t.profile_visibility is distinct from 'dont_share'
   and not exists(select 1 from unnest(coalesce(t.blocked_companies,'{}')) blocked
     where lower(btrim(blocked)) in (lower(btrim(w.company_name)),lower(btrim(w.published_name)),lower(w.company_workspace_id::text))))
$function$;

-- company_first_outbox_is_deliverable_v1: 20261026054133_company_candidate_email_without_slack.sql, as patched by 20261103125705_internal_role_agent_introductions.sql
CREATE OR REPLACE FUNCTION public.company_first_outbox_is_deliverable_v1(p_outbox_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.company_first_slack_outbox outbox
    where outbox.id=p_outbox_id and cardinality(outbox.candidate_ids)>0
      and outbox.delivery_kind in ('company_first','accepted_connection')
      and (
        (outbox.delivery_channel='slack' and exists (
          select 1 from public.company_slack_channels channel
          join public.company_slack_integrations integration on integration.company_workspace_id=outbox.company_workspace_id
            and integration.status='active' and integration.bot_token_ciphertext is not null
          where channel.id=outbox.channel_id and channel.company_workspace_id=outbox.company_workspace_id and channel.is_enabled))
        or outbox.delivery_channel='email'
      )
      and not exists (
        select 1 from unnest(outbox.candidate_ids) candidate(id)
        left join public.company_intro_candidates intro on intro.id=candidate.id and intro.company_workspace_id=outbox.company_workspace_id
        left join public.company_roles role on role.role_id=intro.role_id
        left join public.company_internal_roles internal_role on internal_role.role_id=intro.role_id
        left join public.company_workspace workspace on workspace.company_workspace_id=outbox.company_workspace_id
        left join public.talent_users talent on talent.user_id=intro.talent_id
        left join public.talent_setting setting on setting.user_id=intro.talent_id
        left join public.talent_opportunity_recommendation rec on rec.id=intro.recommendation_id
        where intro.id is null or talent.user_id is null or talent.deleted_at is not null
          or setting.user_id is null or setting.is_onboarding_done is not true
          or setting.profile_visibility is null
          or (outbox.delivery_kind='company_first' and setting.profile_visibility<>'open_to_matches')
          or (outbox.delivery_kind='accepted_connection' and setting.profile_visibility not in ('open_to_matches','exceptional_only'))
          or exists (select 1 from unnest(coalesce(setting.blocked_companies,'{}'::text[])) blocked(name)
            where lower(btrim(blocked.name)) in (lower(btrim(workspace.company_name)),lower(btrim(coalesce(workspace.published_name,'')))))
          or role.role_id is null or role.source_type<>'internal' or role.status<>'active' or coalesce(role.is_expired,false)
          or (role.expires_at is not null and role.expires_at<=now())
          or coalesce(lower(btrim(role.information->>'testOnly')),'') in ('true','1','yes','on')
          or public.role_matching_slot_type_v1(role.role_id,now())='unavailable'
          or (outbox.delivery_channel='slack' and exists (select 1 from public.company_role_notification_channels opt_out
            where opt_out.role_id=intro.role_id and opt_out.channel_id=outbox.channel_id))
          or (outbox.delivery_channel='email' and not public.company_role_candidate_email_enabled_v1(intro.role_id))
          or (outbox.delivery_kind='company_first' and (intro.status<>'ready' or internal_role.is_company_first_search is not true))
          or (outbox.delivery_kind='accepted_connection' and (
            intro.status<>'closed' or intro.close_reason is distinct from 'route_replaced'
            or intro.presentation->>'deliveryKind' is distinct from 'accepted_connection'
            or internal_role.is_harper_tailored_role is distinct from false
            or rec.agent_introduction_root_id is not null or rec.id is null or rec.feedback is distinct from 'like' or rec.saved_stage is distinct from 'connected'
            or rec.opportunity_type='intro_request'
            or public.current_talent_recommendation_id_v1(rec.id)<>rec.id
            or rec.talent_id<>intro.talent_id or rec.role_id<>intro.role_id
            or exists (select 1 from public.talent_opportunity_recommendation newer
              where newer.talent_id=rec.talent_id and newer.role_id=rec.role_id
                and (newer.created_at,newer.id)>(rec.created_at,rec.id))
            or not exists (select 1 from public.talent_opportunity_tag tag
              where tag.talent_id=intro.talent_id and tag.opportunity_id=intro.role_id and tag.tag='내부:연결대기')
            or exists (select 1 from public.talent_opportunity_tag tag
              where tag.talent_id=intro.talent_id and tag.opportunity_id=intro.role_id
                and (tag.tag in ('내부:연결됨','내부:최종오퍼','내부:프로세스중단','내부:거절','내부:아카이브') or tag.tag like '내부단계:%'))
          ))
      )
  );
$function$;

-- company_role_search_inventory_v1: 20261111060000_requested_search_old_memory_scores.sql
CREATE OR REPLACE FUNCTION public.company_role_search_inventory_v1(p_workspace uuid, p_role uuid, p_version text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with last_search as (
    select id, source_cutoff as cutoff from public.company_first_search_runs
    where company_workspace_id=p_workspace and status='succeeded'
      and (role_id=p_role or p_role=any(requested_role_ids) or p_role=any(scheduled_role_ids))
      and source_cutoff is not null
    order by source_cutoff desc, id desc limit 1
  ), population as (
    select talent.user_id, talent.created_at,
      exists(select 1 from public.company_role_candidate_evaluations e
        where e.company_workspace_id=p_workspace and e.role_id=p_role and e.talent_id=talent.user_id
          and e.brief_version=p_version
          and not (e.input_contract_version is null and e.stage in (1,2)
            and exists(select 1 from public.company_first_search_runs memory_run
              where memory_run.id=e.run_id and memory_run.contract_version='company_agentic_role_search_v1'))
          and (e.stage=2 or (e.stage=1 and e.assessment->>'proceedToStage2'='false'
            and not exists(select 1 from public.company_role_candidate_evaluations later
              where later.role_id=e.role_id and later.talent_id=e.talent_id and later.brief_version=e.brief_version
                and later.stage=1 and (later.evaluated_at,later.id)>(e.evaluated_at,e.id)
                and not (later.input_contract_version is null and later.stage in (1,2)
                  and exists(select 1 from public.company_first_search_runs memory_run
                    where memory_run.id=later.run_id and memory_run.contract_version='company_agentic_role_search_v1')))))) as assessed
    from public.talent_users talent join public.talent_setting settings on settings.user_id=talent.user_id
    join public.company_workspace workspace on workspace.company_workspace_id=p_workspace
    join public.company_roles role on role.role_id=p_role and role.company_workspace_id=p_workspace
    where talent.deleted_at is null and settings.is_onboarding_done is true
      and settings.profile_visibility='open_to_matches'
      and not exists(select 1 from unnest(coalesce(settings.blocked_companies,'{}'::text[])) blocked(name)
        where lower(btrim(blocked.name)) in (lower(btrim(workspace.company_name)),lower(btrim(coalesce(workspace.published_name,'')))))
  ) select jsonb_build_object('newMembersSince',(select cutoff from last_search),
      'newMembersSinceRunId',(select id from last_search),'shareable',count(*),'unassessed',count(*) filter(where not assessed),
      'newUnassessed',count(*) filter(where not assessed and created_at>coalesce((select cutoff from last_search),'-infinity'::timestamptz)))
    from population
$function$;

-- handoff_ready_company_candidate_on_acceptance_v1: 20260928045449_company_first_score_reuse_and_recommendation_history.sql, as patched by 20261020130031_ops_private_reengagement.sql
CREATE OR REPLACE FUNCTION public.handoff_ready_company_candidate_on_acceptance_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_intro public.company_intro_candidates%rowtype;
  v_workspace uuid;
begin
  if public.ops_private_contact_for_recommendation_v1(new.id) is not null then
    return new;
  end if;
  if new.feedback is distinct from 'like' or new.saved_stage is distinct from 'connected'
     or new.opportunity_type = 'intro_request' then return new; end if;
  select role.company_workspace_id into v_workspace from public.company_roles role
  where role.role_id = new.role_id and role.source_type = 'internal';
  if v_workspace is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('talent-role-recommendation-change:' || new.talent_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('company_talent_route:' || v_workspace::text || ':' || new.talent_id::text, 0));
  select * into v_intro from public.company_intro_candidates
  where talent_id = new.talent_id and role_id = new.role_id and status = 'ready' for update;
  if v_intro.id is null then return new; end if;
  if not exists (
    select 1 from public.talent_setting setting
    join public.talent_users talent on talent.user_id = setting.user_id
    join public.company_workspace workspace on workspace.company_workspace_id = v_workspace
    where setting.user_id = new.talent_id and talent.deleted_at is null
      and setting.is_onboarding_done is true and setting.profile_visibility = 'open_to_matches'
      and not exists (
        select 1 from unnest(coalesce(setting.blocked_companies, '{}'::text[])) blocked(name)
        where lower(btrim(blocked.name)) in (lower(btrim(workspace.company_name)),lower(btrim(coalesce(workspace.published_name,''))))
      )
  ) then
    update public.company_intro_candidates set status = 'closed', close_reason = 'privacy_withdrawn',
      revision = revision + 1, updated_at = now() where id = v_intro.id;
    return new;
  end if;
  update public.company_intro_candidates set status = 'closed', close_reason = 'route_replaced',
    talent_decision_at = coalesce(new.feedback_at, now()), revision = revision + 1, updated_at = now()
  where id = v_intro.id;
  delete from public.talent_opportunity_tag where talent_id = new.talent_id and opportunity_id = new.role_id
    and (tag like '내부:%' or tag like '내부단계:%');
  insert into public.talent_opportunity_tag(talent_id,opportunity_id,tag)
    values(new.talent_id,new.role_id,'내부:연결대기');
  update public.talent_opportunity_recommendation set processed_stage = 'pending_connection', updated_at = now()
    where id = new.id;
  insert into public.talent_progress(talent_id,role_id,recommendation_id,user_id,kind,text,metadata)
    values(new.talent_id,new.role_id,new.id,new.talent_id,'candidate_role_recommendation_accepted','후보자가 기존 Harper 추천을 수락해 연결 대기로 이동했습니다.',
      jsonb_build_object('source','existing_company_proposal','companyIntroCandidateId',v_intro.id,
        'stage','pending_connection','acceptedAt',new.feedback_at));
  return new;
end;
$function$;

-- scheduled_candidate_delivery_is_current_v1: 20261027074848_free_role_matching_and_three_intros.sql
CREATE OR REPLACE FUNCTION public.scheduled_candidate_delivery_is_current_v1(p_talent uuid, p_role uuid, p_delivery uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
select exists(
  select 1 from public.talent_opportunity_matching_review selected
  left join public.company_first_search_runs search on search.id=selected.run_id
  left join public.opportunity_discovery_run source on source.id=selected.source_discovery_run_id
    and source.talent_id=selected.talent_id
  left join public.opportunity_discovery_run delivery on delivery.id=p_delivery and delivery.talent_id=p_talent
  join public.company_roles role on role.role_id=selected.opportunity_id
  join public.company_workspace company on company.company_workspace_id=role.company_workspace_id
  join public.talent_users talent on talent.user_id=selected.talent_id
  join public.talent_setting setting on setting.user_id=talent.user_id
  where selected.talent_id=p_talent and selected.opportunity_id=p_role
    and selected.decision in ('candidate_first','both') and selected.closed_at is null
    and (selected.recommendation_id is null or exists (
      select 1 from public.talent_opportunity_recommendation own_rec
      where own_rec.id=selected.recommendation_id and own_rec.discovery_run_id=p_delivery))
    and (selected.discovery_run_id is null or selected.discovery_run_id=p_delivery)
    and (p_delivery is null or (
      delivery.context_metrics->'internalContactSelection'->'selectedReviewIds' ? selected.id::text
      and delivery.context_metrics->'internalContactSelection'->'result'->'roleIds' ? p_role::text
    ) or (
      -- Keep already queued/sealed deliveries compatible during rollout.
      selected.discovery_run_id=p_delivery
      and delivery.trigger_payload->'manualInternalRecommendation'->>'matchingReviewId'=selected.id::text
    ))
    and selected.not_before<=now()
    and not exists (
      select 1 from public.opportunity_discovery_run contact_run
      where contact_run.talent_id=p_talent
        and (contact_run.context_metrics->'internalContactSelection'->'rejectedReviewIds' ? selected.id::text
          or (contact_run.context_metrics->'internalContactSelection'->'handledReviewIds' ? selected.id::text
        and (contact_run.context_metrics->'internalContactSelection'->'result'->'roleIds'='[]'::jsonb
          or exists (
            select 1 from public.talent_opportunity_delivery sent
            where sent.discovery_run_id=contact_run.id and sent.talent_id=p_talent
              and sent.channel='email' and sent.status='sent'
              and not exists (
                select 1 from jsonb_array_elements_text(
                  contact_run.context_metrics->'internalContactSelection'->'result'->'roleIds') chosen(id)
                where not coalesce(sent.payload->'recommendationExposures'
                  @> jsonb_build_array(jsonb_build_object('roleId',chosen.id)),false)))))))
    and (search.contract_version='scheduled_agentic_role_search_v1' or source.id is not null)
    and exists (
      select 1 from public.company_role_candidate_evaluations evaluation
      where evaluation.talent_id=p_talent and evaluation.role_id=p_role
        and evaluation.stage=2 and evaluation.input_contract_version='worker_behavior_v1'
        and evaluation.brief_version=selected.evaluation_ref->>'briefVersion'
        and evaluation.input_fingerprint=selected.input_fingerprint
        and (evaluation.id::text=selected.evaluation_ref->>'evaluationId'
          or (selected.evaluation_ref->>'evaluationId' is null
            and evaluation.run_id::text=selected.evaluation_ref->>'runId'))
    )
    and selected.evaluation_ref->>'inputContractVersion'='worker_behavior_v1'
    and selected.evaluation_ref->>'briefVersion'=public.company_role_search_brief_version_v1(p_role)
    and selected.evaluation_ref->>'talentSourceFingerprint'=public.scheduled_talent_source_fingerprint_v1(p_talent)
    and selected.evaluation_ref->>'companyMemoryFingerprint'=public.scheduled_company_memory_fingerprint_v1(p_role)
    and selected.evaluation_ref->>'inputFingerprint'=selected.input_fingerprint
    and role.source_type='internal' and role.status='active' and not coalesce(role.is_expired,false)
    and (role.expires_at is null or role.expires_at>now())
    and lower(coalesce(role.information->>'testOnly','false')) not in ('true','1','yes','on')
    and public.role_matching_slot_type_v1(p_role,now()) in ('free','paid')
    and talent.deleted_at is null
    and setting.profile_visibility in ('open_to_matches','exceptional_only')
    and not exists(select 1 from unnest(coalesce(setting.blocked_companies,'{}'::text[])) blocked(name)
      where lower(btrim(blocked.name)) in (lower(btrim(company.company_name)),lower(btrim(coalesce(company.published_name,'')))))
    and not exists(select 1 from public.talent_opportunity_recommendation rec
      where rec.talent_id=p_talent and rec.role_id=p_role and rec.discovery_run_id is distinct from p_delivery)
    and not exists(select 1 from public.company_intro_candidates intro
      where intro.talent_id=p_talent and intro.role_id=p_role
        and (intro.status in ('awaiting_talent','connecting','connected','passed') or intro.close_reason='company_passed'))
    and not exists(select 1 from public.talent_opportunity_tag tag
      where tag.talent_id=p_talent and tag.opportunity_id=p_role
        and (tag.tag in ('내부:연결대기','내부:연결됨','내부:최종오퍼') or tag.tag like '내부단계:%'))
);
$function$;

-- write_career_opportunities: 20261118110000_career_stop_using_external_roles_enabled.sql
CREATE OR REPLACE FUNCTION public.write_career_opportunities(p_talent uuid, p_operation text, p_command jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare old_op public.talent_matching_operations; item jsonb; rec public.talent_opportunity_recommendation;
  selection public.talent_opportunity_matching_review; source public.career_daily_sources;
  publishing_run uuid:=nullif(p_command->>'backgroundRunId','')::uuid;
  role public.company_roles; target uuid:=nullif(p_command->>'matchingId','')::uuid;
  item_role uuid; item_company uuid; employer uuid;
  action text:=p_command->>'action'; all_lists boolean:=coalesce((p_command->>'allLists')::boolean,false);
  kept uuid[]:='{}'; changed uuid[]:='{}'; member_id uuid; receipt jsonb; current_revision text;
begin
  perform pg_advisory_xact_lock(hashtextextended('talent-role-recommendation-change:'||p_talent,0));
  perform pg_advisory_xact_lock(hashtextextended('career-matching:'||p_talent::text,0));
  select * into old_op from public.talent_matching_operations where talent_id=p_talent and operation_id=p_operation;
  if found then
    if old_op.command is distinct from p_command then raise exception 'Operation identity reused with different command'; end if;
    return old_op.result;
  end if;
  if publishing_run is not null and not exists(select 1 from public.opportunity_discovery_run where id=publishing_run and talent_id=p_talent and status='handed_off' and trigger_payload->>'runContract'='career_agent_v1') then raise exception 'Publication invocation unavailable'; end if;
  if target is not null and not exists(select 1 from public.talent_matchings where id=target and talent_id=p_talent) then raise exception 'Matching unavailable'; end if;
  if not exists(select 1 from public.talent_users where user_id=p_talent and deleted_at is null) then raise exception 'Talent unavailable'; end if;
  if action not in ('add','update','archive','restore','replace','reset') then raise exception 'Unknown list operation'; end if;
  current_revision:=public.career_opportunity_list_revision(p_talent,target,all_lists);
  if (action in ('replace','reset') or nullif(p_command->>'expectedRevision','') is not null) and current_revision is distinct from p_command->>'expectedRevision' then raise exception 'List changed; read its current revision'; end if;
  if all_lists and action not in ('reset','archive') then raise exception 'Select one list for writes'; end if;
  for item in select value from jsonb_array_elements(coalesce(p_command->'items','[]'::jsonb)) loop
    item_role:=nullif(item->>'roleId','')::uuid;
    item_company:=nullif(item->>'companyWorkspaceId','')::uuid;
    if item_role is not null and item_company is not null then raise exception 'An item targets either roleId or companyWorkspaceId'; end if;
    select * into rec from public.talent_opportunity_recommendation r where r.talent_id=p_talent
      and (case when nullif(item->>'recommendationId','') is not null then r.id=public.current_talent_recommendation_id_v1((item->>'recommendationId')::uuid)
        when item_company is not null then r.company_workspace_id=item_company else r.role_id=item_role end)
      and r.id=public.current_talent_recommendation_id_v1(r.id)
      order by r.created_at desc,r.id desc limit 1 for update;
    if not found then
      if action not in ('add','replace') then raise exception 'Recommendation unavailable'; end if;
      if item_company is not null then
        if not exists(select 1 from public.company_workspace where company_workspace_id=item_company) then raise exception 'Company is unavailable: %', item_company; end if;
        if public.career_company_blocked_v1(p_talent,item_company) then raise exception 'Company is blocked'; end if;
        if nullif(item->>'evaluationId','') is not null and not exists(select 1 from public.talent_external_evaluations e where e.id=(item->>'evaluationId')::uuid and e.talent_id=p_talent and e.company_workspace_id=item_company) then raise exception 'Evaluation reference unavailable'; end if;
        insert into public.talent_opportunity_recommendation(talent_id,company_workspace_id,kind,opportunity_type,rank,fit_summary,fit_reasons,tradeoffs,evidence)
          values(p_talent,item_company,'career_agent','company',coalesce((item->>'rank')::integer,0),coalesce(item->>'explanation',''),'[]','[]',jsonb_strip_nulls(jsonb_build_object('evaluationId',nullif(item->>'evaluationId',''),'backgroundRunId',publishing_run))) returning * into rec;
      else
      select * into role from public.company_roles where role_id=item_role;
      if not found then raise exception 'Role is unavailable: %', item->>'roleId'; end if;
      if role.source_type='internal' then
        select * into selection from public.talent_opportunity_matching_review m
          where m.talent_id=p_talent and m.opportunity_id=role.role_id
            and public.career_internal_selection_available_v1(p_talent,m.id)
          order by m.reviewed_at desc,m.id desc limit 1 for update;
        -- An available selection is linked when present; it is not required.
        for source in select * from public.career_daily_sources d where d.talent_id=p_talent
          and d.source_kind='talent_selection' and d.source_id in (select m.id::text from public.talent_opportunity_matching_review m
            where m.talent_id=p_talent and m.opportunity_id=role.role_id and m.closed_at is null and m.recommendation_id is null)
          and d.cancelled_at is null and d.finished_at is null for update
        loop
          if source.run_id is not null and source.run_id is distinct from publishing_run
            and exists(select 1 from public.opportunity_discovery_run where id=source.run_id and status in ('queued','running','handed_off'))
            then raise exception 'This proposal is already being prepared in the current Career update'; end if;
        end loop;
        if not exists(select 1 from public.talent_setting t where t.user_id=p_talent
          and t.profile_visibility is distinct from 'dont_share') then
          raise exception 'Internal recommendations disabled';
        end if;
        if role.status not in ('active','paused','top_priority') or coalesce(role.is_expired,false)
          or (role.expires_at is not null and role.expires_at<=now()) then
          raise exception 'Role is unavailable';
        end if;
        if lower(btrim(coalesce(role.information->>'testOnly','false'))) in ('true','1','yes','on')
          and not (nullif(role.information->>'testFixture','') is not null
            and coalesce(role.information->'testTalentIds','[]'::jsonb) ? p_talent::text) then
          raise exception 'Test Role unavailable';
        end if;
        insert into public.talent_opportunity_recommendation(talent_id,role_id,kind,opportunity_type,rank,fit_summary,fit_reasons,tradeoffs,evidence)
          values(p_talent,role.role_id,'career_agent','internal_recommendation',coalesce((item->>'rank')::integer,0),coalesce(item->>'explanation',''),'[]','[]',jsonb_build_object('operationId',p_operation,'selectionId',selection.id,'backgroundRunId',publishing_run)) returning * into rec;
        update public.talent_opportunity_matching_review set recommendation_id=rec.id
          where talent_id=p_talent and opportunity_id=role.role_id and closed_at is null
            and recommendation_id is null and decision in ('candidate_first','both');
        update public.career_daily_sources set cancelled_at=now() where talent_id=p_talent
          and source_kind='talent_selection' and source_id in (select id::text from public.talent_opportunity_matching_review
            where talent_id=p_talent and opportunity_id=role.role_id and recommendation_id=rec.id)
          and cancelled_at is null and finished_at is null and run_id is distinct from publishing_run;
        if publishing_run is null then
          update public.career_daily_sources set cancelled_at=now() where talent_id=p_talent
            and source_kind='talent_selection' and source_id in (select id::text from public.talent_opportunity_matching_review
            where talent_id=p_talent and opportunity_id=role.role_id and recommendation_id=rec.id) and cancelled_at is null and finished_at is null;
        end if;
        if target is not null then
          delete from public.talent_opportunity_memberships where talent_id=p_talent and recommendation_id=rec.id and matching_id is null;
        end if;
      else
      if coalesce(role.is_expired,false) or role.status in ('closed','expired','inactive','archived','ended') or (role.expires_at is not null and role.expires_at<=now()) or lower(coalesce(role.information->>'testOnly','false'))='true' then raise exception 'Role is unavailable'; end if;
      -- A posting a user submitted privately stays with the people who submitted it.
      if role.source_provider='user_submitted' and not (coalesce(role.information->'submittedTalentIds','[]'::jsonb) ? p_talent::text)
        then raise exception 'Role is unavailable'; end if;
      if public.career_company_blocked_v1(p_talent,role.company_workspace_id) then raise exception 'Company is blocked'; end if;
      if nullif(item->>'evaluationId','') is not null and not exists(select 1 from public.talent_external_evaluations e where e.id=(item->>'evaluationId')::uuid and e.talent_id=p_talent and e.role_id=role.role_id) then raise exception 'Evaluation reference unavailable'; end if;
      insert into public.talent_opportunity_recommendation(talent_id,role_id,kind,opportunity_type,rank,fit_summary,fit_reasons,tradeoffs,evidence)
        values(p_talent,role.role_id,'career_agent','external_jd',coalesce((item->>'rank')::integer,0),coalesce(item->>'explanation',''),'[]','[]',jsonb_strip_nulls(jsonb_build_object('evaluationId',nullif(item->>'evaluationId','')))) returning * into rec;
      end if;
      end if;
    end if;
    if action in ('add','restore','replace') then
      if rec.role_id is not null then
        select * into strict role from public.company_roles where role_id=rec.role_id;
        if coalesce(role.is_expired,false) or role.status in ('closed','expired','inactive','archived','ended') or (role.expires_at is not null and role.expires_at<=now()) then raise exception 'Role is unavailable'; end if;
        if lower(coalesce(role.information->>'testOnly','false'))='true' and not coalesce(role.information->'testTalentIds','[]'::jsonb) ? p_talent::text then raise exception 'Test Role unavailable'; end if;
        employer:=role.company_workspace_id;
      else
        employer:=rec.company_workspace_id;
      end if;
      if public.career_company_blocked_v1(p_talent,employer) then raise exception 'Company is blocked'; end if;
    end if;
    if item_role is not null and rec.role_id is distinct from item_role then raise exception 'Recommendation role mismatch'; end if;
    if item_company is not null and rec.company_workspace_id is distinct from item_company then raise exception 'Recommendation company mismatch'; end if;
    if action='archive' and all_lists then
      update public.talent_opportunity_memberships set archived_at=now(),revision=revision+1,updated_at=now() where talent_id=p_talent and public.current_talent_recommendation_id_v1(recommendation_id)=rec.id;
    elsif action='update' then
      select m.id into member_id from public.talent_opportunity_memberships m
      where m.talent_id=p_talent and m.matching_id is not distinct from target
        and public.current_talent_recommendation_id_v1(m.recommendation_id)=rec.id
      order by (m.recommendation_id=rec.id) desc,m.updated_at desc,m.id desc limit 1;
      if member_id is null then raise exception 'Membership unavailable'; end if;
      update public.talent_opportunity_memberships set
        explanation=coalesce(item->>'explanation',explanation),rank=coalesce((item->>'rank')::integer,rank),
        revision=revision+1,updated_at=now() where id=member_id;
    else
      insert into public.talent_opportunity_memberships(talent_id,matching_id,recommendation_id,role_id,company_workspace_id,explanation,rank,archived_at)
        values(p_talent,target,rec.id,rec.role_id,rec.company_workspace_id,coalesce(item->>'explanation',rec.fit_summary,''),coalesce((item->>'rank')::integer,0),case when action='archive' then now() else null end)
        on conflict(talent_id,(coalesce(matching_id,'00000000-0000-0000-0000-000000000000'::uuid)),recommendation_id)
        do update set explanation=coalesce(item->>'explanation',talent_opportunity_memberships.explanation),rank=coalesce((item->>'rank')::integer,talent_opportunity_memberships.rank),
          archived_at=case when action='archive' then now() when action in ('restore','add','replace') then null else talent_opportunity_memberships.archived_at end,
          revision=talent_opportunity_memberships.revision+1,updated_at=now() returning id into member_id;
      kept:=array_append(kept,member_id);
    end if;
    changed:=array_append(changed,rec.id);
  end loop;
  if action in ('replace','reset') then
    update public.talent_opportunity_memberships set archived_at=now(),revision=revision+1,updated_at=now()
    where talent_id=p_talent and (all_lists or matching_id is not distinct from target) and archived_at is null and not(id=any(kept));
  end if;
  insert into public.talent_matching_operations values(p_talent,p_operation,p_command,'{"listRevision":null}',now());
  receipt:=jsonb_build_object('action',action,'matchingId',target,'allLists',all_lists,'recommendationIds',changed,'listRevision',public.career_opportunity_list_revision(p_talent,target,all_lists));
  update public.talent_matching_operations set result=receipt where talent_id=p_talent and operation_id=p_operation;
  return receipt;
end $function$;

-- get_ops_talent_metrics_v1: 20261113014810_ops_talent_metrics_user_activity_only.sql
CREATE OR REPLACE FUNCTION public.get_ops_talent_metrics_v1(p_from date, p_to date, p_interval text DEFAULT 'week'::text, p_excluded_email_terms text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := least(p_from, p_to);
  v_to date := greatest(p_from, p_to);
  v_start timestamptz;
  v_requested_end timestamptz;
  v_effective_end timestamptz;
  v_duration interval;
  v_comparison_start timestamptz;
  v_activity_start timestamptz;
  v_generated_at timestamptz := clock_timestamp();
  v_result jsonb;
begin
  if p_from is null or p_to is null then
    raise exception 'from and to are required';
  end if;

  if v_to - v_from + 1 > 366 then
    raise exception 'date range cannot exceed 366 days';
  end if;

  if p_interval not in ('day', 'week', 'month') then
    raise exception 'interval must be day, week, or month';
  end if;

  v_start := v_from::timestamp at time zone 'Asia/Seoul';
  v_requested_end := (v_to + 1)::timestamp at time zone 'Asia/Seoul';
  v_effective_end := greatest(v_start, least(v_requested_end, v_generated_at));
  v_duration := v_requested_end - v_start;
  v_comparison_start := v_start - v_duration;
  v_activity_start := v_comparison_start - interval '14 days';

  with
  included_users as materialized (
    select
      u.user_id,
      u.created_at
    from public.talent_users u
    where u.deleted_at is null
      and split_part(lower(coalesce(u.email, '')), '@', 2) <> 'matchharper.com'
      and not exists (
        select 1
        from unnest(coalesce(p_excluded_email_terms, '{}'::text[])) term(value)
        where nullif(btrim(term.value), '') is not null
          and position(lower(btrim(term.value)) in lower(coalesce(u.email, ''))) > 0
      )
  ),
  internal_roles as materialized (
    select role.role_id
    from public.company_roles role
    where lower(coalesce(role.source_type, '')) = 'internal'
      and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true'
  ),
  test_only_roles as materialized (
    select role.role_id
    from public.company_roles role
    where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
  ),
  event_completion as materialized (
    select
      event.talent_id as user_id,
      min(event.created_at) as completed_at
    from public.talent_activity_events event
    join included_users users on users.user_id = event.talent_id
    where event.event_type = 'onboarding_completed'
    group by event.talent_id
  ),
  completion as materialized (
    select
      setting.user_id,
      coalesce(event.completed_at, setting.updated_at) as completed_at
    from public.talent_setting setting
    join included_users users on users.user_id = setting.user_id
    left join event_completion event on event.user_id = setting.user_id
    where setting.is_onboarding_done is true
  ),
  ready_talents as materialized (
    select completion.user_id, completion.completed_at
    from completion
    join public.talent_setting setting on setting.user_id = completion.user_id
    where lower(coalesce(setting.profile_visibility, '')) <> 'dont_share'
  ),
  scoped_messages as materialized (
    select
      message.user_id,
      message.created_at as occurred_at,
      char_length(message.content) as character_count
    from public.talent_messages message
    join included_users users on users.user_id = message.user_id
    where message.role = 'user'
      and message.created_at >= v_comparison_start
      and message.created_at < v_effective_end
  ),
  activity_events as materialized (
    select message.user_id, message.created_at as occurred_at, true as is_interaction
    from public.talent_messages message
    join included_users users on users.user_id = message.user_id
    where message.role = 'user'
      and message.created_at >= v_activity_start
      and message.created_at < v_effective_end

    union all

    select log.user_id, log.created_at, left(coalesce(log.type, ''), 7) = 'career_'
    from public.logs log
    join included_users users on users.user_id = log.user_id
    where (log.type = 'login_completed' or left(coalesce(log.type, ''), 7) = 'career_')
      and log.created_at >= v_activity_start
      and log.created_at < v_effective_end

    union all

    select recommendation.talent_id, recommendation.viewed_at, true
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    where recommendation.viewed_at >= v_activity_start
      and recommendation.viewed_at < v_effective_end
      and not exists (
        select 1 from test_only_roles test_role where test_role.role_id = recommendation.role_id
      )

    union all

    select recommendation.talent_id, recommendation.clicked_at, true
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    where recommendation.clicked_at >= v_activity_start
      and recommendation.clicked_at < v_effective_end
      and not exists (
        select 1 from test_only_roles test_role where test_role.role_id = recommendation.role_id
      )

    union all

    select recommendation.talent_id, recommendation.feedback_at, true
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    where recommendation.feedback_at >= v_activity_start
      and recommendation.feedback_at < v_effective_end
      and not exists (
        select 1 from test_only_roles test_role where test_role.role_id = recommendation.role_id
      )
  ),
  latest_decisions as materialized (
    select distinct on (recommendation.talent_id, recommendation.role_id)
      recommendation.talent_id,
      recommendation.role_id,
      case
        when lower(btrim(recommendation.feedback)) in ('like', 'positive') then 'accepted'
        else 'rejected'
      end as decision,
      coalesce(recommendation.feedback_at, recommendation.updated_at) as decided_at
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    where lower(btrim(coalesce(recommendation.feedback, ''))) in (
      'like', 'positive', 'dislike', 'negative'
    )
      and not exists (
        select 1 from test_only_roles test_role where test_role.role_id = recommendation.role_id
      )
    order by
      recommendation.talent_id,
      recommendation.role_id,
      coalesce(recommendation.feedback_at, recommendation.updated_at) desc,
      recommendation.id desc
  ),
  internal_pairs as materialized (
    select
      recommendation.talent_id,
      recommendation.role_id,
      min(recommendation.recommended_at) as first_recommended_at
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    join internal_roles role on role.role_id = recommendation.role_id
    group by recommendation.talent_id, recommendation.role_id
  ),
  internal_outcomes as materialized (
    select
      pair.talent_id,
      pair.role_id,
      pair.first_recommended_at,
      decision.decision = 'accepted'
        and decision.decided_at >= pair.first_recommended_at
        and decision.decided_at <= pair.first_recommended_at + interval '14 days'
        as accepted_within_14_days
    from internal_pairs pair
    left join latest_decisions decision
      on decision.talent_id = pair.talent_id
      and decision.role_id = pair.role_id
  ),
  stage_events as materialized (
    select
      progress.talent_id,
      progress.role_id,
      case
        when lower(btrim(coalesce(progress.metadata ->> 'stage', ''))) like 'custom:%' then 'custom'
        else lower(btrim(coalesce(progress.metadata ->> 'stage', '')))
      end as stage,
      progress.created_at as occurred_at
    from public.talent_progress progress
    join included_users users on users.user_id = progress.talent_id
    join internal_roles role on role.role_id = progress.role_id
    where progress.kind = 'org_stage_change'

    union all

    select
      tag.talent_id,
      tag.opportunity_id,
      case
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:연결대기' then 'pending_connection'
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:연결됨' then 'connected'
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:최종오퍼' then 'final_offer'
        when regexp_replace(tag.tag, '\s+', '', 'g') like '내부단계:%' then 'custom'
        else null
      end,
      tag.updated_at
    from public.talent_opportunity_tag tag
    join included_users users on users.user_id = tag.talent_id
    join internal_roles role on role.role_id = tag.opportunity_id
  ),
  pair_stage_first as materialized (
    select
      stage.talent_id,
      stage.role_id,
      min(stage.occurred_at) filter (where stage.stage = 'pending_connection') as pending_at,
      min(stage.occurred_at) filter (
        where stage.stage in ('connected', 'final_offer', 'custom')
      ) as connected_at
    from stage_events stage
    where stage.stage is not null
    group by stage.talent_id, stage.role_id
  ),
  periods(period_key, start_at, end_at) as (
    values
      ('current'::text, v_start, v_effective_end),
      ('comparison'::text, v_comparison_start, v_start)
  ),
  period_metrics as (
    select
      period.period_key,
      (
        select count(*)::bigint
        from scoped_messages message
        where message.occurred_at >= period.start_at and message.occurred_at < period.end_at
      ) as message_count,
      (
        select count(distinct message.user_id)::bigint
        from scoped_messages message
        where message.occurred_at >= period.start_at and message.occurred_at < period.end_at
      ) as message_sender_count,
      (
        select coalesce(sum(message.character_count), 0)::numeric
        from scoped_messages message
        where message.occurred_at >= period.start_at and message.occurred_at < period.end_at
      ) as message_character_count,
      (
        select count(distinct activity.user_id)::bigint
        from activity_events activity
        where activity.is_interaction
          and activity.occurred_at >= period.start_at
          and activity.occurred_at < period.end_at
      ) as interaction_talent_count,
      (
        select count(distinct activity.user_id)::bigint
        from activity_events activity
        where activity.occurred_at >= greatest(period.start_at, period.end_at - interval '1 day')
          and activity.occurred_at < period.end_at
      ) as dau,
      (
        select count(distinct activity.user_id)::bigint
        from activity_events activity
        where activity.occurred_at >= greatest(period.start_at, period.end_at - interval '7 days')
          and activity.occurred_at < period.end_at
      ) as wau,
      (
        select count(distinct activity.user_id)::bigint
        from activity_events activity
        where activity.occurred_at >= period.end_at - interval '14 days'
          and activity.occurred_at < period.end_at - interval '7 days'
      ) as retention_base_talent_count,
      (
        select count(*)::bigint
        from (
          select distinct previous.user_id
          from activity_events previous
          where previous.occurred_at >= period.end_at - interval '14 days'
            and previous.occurred_at < period.end_at - interval '7 days'
            and exists (
              select 1
              from activity_events current_activity
              where current_activity.user_id = previous.user_id
                and current_activity.occurred_at >= greatest(
                  period.start_at,
                  period.end_at - interval '7 days'
                )
                and current_activity.occurred_at < period.end_at
            )
        ) retained
      ) as retained_talent_count,
      (
        select count(*)::bigint
        from latest_decisions decision
        where decision.decision = 'accepted'
          and decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_accepted_count,
      (
        select count(*)::bigint
        from latest_decisions decision
        where decision.decision = 'rejected'
          and decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_rejected_count,
      (
        select count(*)::bigint
        from internal_outcomes outcome
        where outcome.first_recommended_at >= period.start_at
          and outcome.first_recommended_at < period.end_at
          and outcome.first_recommended_at <= v_generated_at - interval '14 days'
      ) as internal_matured_recommendation_count,
      (
        select count(*)::bigint
        from internal_outcomes outcome
        where outcome.first_recommended_at >= period.start_at
          and outcome.first_recommended_at < period.end_at
          and outcome.first_recommended_at <= v_generated_at - interval '14 days'
          and outcome.accepted_within_14_days
      ) as internal_accepted_count,
      (
        select count(*)::bigint
        from included_users users
        where users.created_at >= period.start_at
          and users.created_at < period.end_at
          and users.created_at <= v_generated_at - interval '14 days'
      ) as onboarding_matured_signup_count,
      (
        select count(*)::bigint
        from included_users users
        join completion on completion.user_id = users.user_id
        where users.created_at >= period.start_at
          and users.created_at < period.end_at
          and users.created_at <= v_generated_at - interval '14 days'
          and completion.completed_at >= users.created_at
          and completion.completed_at <= users.created_at + interval '14 days'
      ) as onboarding_completed_within_14_days_count,
      (
        select count(distinct stage.talent_id)::bigint
        from pair_stage_first stage
        where stage.pending_at >= period.start_at and stage.pending_at < period.end_at
      ) as pending_connection_talent_count,
      (
        select count(distinct stage.talent_id)::bigint
        from pair_stage_first stage
        where stage.connected_at >= period.start_at and stage.connected_at < period.end_at
      ) as connected_talent_count,
      (
        select count(*)::bigint
        from ready_talents talent
        where talent.completed_at < period.end_at
          and greatest(period.start_at, talent.completed_at) < period.end_at
      ) as service_ready_talent_count,
      (
        select coalesce(
          sum(
            extract(epoch from period.end_at - greatest(period.start_at, talent.completed_at))
          ) / 86400.0 / 90.0,
          0
        )::numeric
        from ready_talents talent
        where talent.completed_at < period.end_at
          and greatest(period.start_at, talent.completed_at) < period.end_at
      ) as service_ready_talent_quarter_equivalents
    from periods period
  ),
  period_json as (
    select
      metric.period_key,
      jsonb_build_object(
        'averageSentCharactersPerSender', metric.message_character_count / nullif(metric.message_sender_count, 0),
        'averageSentMessagesPerSender', metric.message_count::numeric / nullif(metric.message_sender_count, 0),
        'connectedTalentCount', metric.connected_talent_count,
        'dau', metric.dau,
        'interactionTalentCount', metric.interaction_talent_count,
        'internalAcceptedCount', metric.internal_accepted_count,
        'internalAcceptanceRate', metric.internal_accepted_count::numeric / nullif(metric.internal_matured_recommendation_count, 0),
        'internalMaturedRecommendationCount', metric.internal_matured_recommendation_count,
        'messageCount', metric.message_count,
        'messageSenderCount', metric.message_sender_count,
        'onboardingCompletedWithin14DaysCount', metric.onboarding_completed_within_14_days_count,
        'onboardingCompletionRate', metric.onboarding_completed_within_14_days_count::numeric / nullif(metric.onboarding_matured_signup_count, 0),
        'onboardingMaturedSignupCount', metric.onboarding_matured_signup_count,
        'pendingConnectionTalentCount', metric.pending_connection_talent_count,
        'recommendationAcceptRejectRatio', metric.recommendation_accepted_count::numeric / nullif(metric.recommendation_rejected_count, 0),
        'recommendationAcceptedCount', metric.recommendation_accepted_count,
        'recommendationDecisionAcceptanceRate', metric.recommendation_accepted_count::numeric / nullif(metric.recommendation_accepted_count + metric.recommendation_rejected_count, 0),
        'recommendationRejectedCount', metric.recommendation_rejected_count,
        'retainedTalentCount', metric.retained_talent_count,
        'retentionBaseTalentCount', metric.retention_base_talent_count,
        'retentionRate', metric.retained_talent_count::numeric / nullif(metric.retention_base_talent_count, 0),
        'serviceReadyTalentCount', metric.service_ready_talent_count,
        'serviceReadyTalentQuarterEquivalents', metric.service_ready_talent_quarter_equivalents,
        'verifiedConnectionYieldPer100TalentQuarters', metric.connected_talent_count::numeric * 100 / nullif(metric.service_ready_talent_quarter_equivalents, 0),
        'wau', metric.wau
      ) as value
    from period_metrics metric
  ),
  bucket_bounds as materialized (
    select
      series.local_start::date as bucket_start,
      greatest(v_start, series.local_start at time zone 'Asia/Seoul') as start_at,
      least(
        v_effective_end,
        (series.local_start + case p_interval
          when 'day' then interval '1 day'
          when 'week' then interval '7 days'
          else interval '1 month'
        end) at time zone 'Asia/Seoul'
      ) as end_at
    from generate_series(
      date_trunc(p_interval, v_start at time zone 'Asia/Seoul'),
      date_trunc(p_interval, (v_effective_end - interval '1 microsecond') at time zone 'Asia/Seoul'),
      case p_interval
        when 'day' then interval '1 day'
        when 'week' then interval '7 days'
        else interval '1 month'
      end
    ) series(local_start)
    where v_effective_end > v_start
  ),
  message_buckets as (
    select
      date_trunc(p_interval, message.occurred_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as message_count,
      count(distinct message.user_id)::bigint as sender_count,
      coalesce(sum(message.character_count), 0)::numeric as character_count
    from scoped_messages message
    where message.occurred_at >= v_start and message.occurred_at < v_effective_end
    group by 1
  ),
  interaction_buckets as (
    select
      date_trunc(p_interval, activity.occurred_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(distinct activity.user_id)::bigint as talent_count
    from activity_events activity
    where activity.is_interaction
      and activity.occurred_at >= v_start
      and activity.occurred_at < v_effective_end
    group by 1
  ),
  decision_buckets as (
    select
      date_trunc(p_interval, decision.decided_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*) filter (where decision.decision = 'accepted')::bigint as accepted_count,
      count(*) filter (where decision.decision = 'rejected')::bigint as rejected_count
    from latest_decisions decision
    where decision.decided_at >= v_start and decision.decided_at < v_effective_end
    group by 1
  ),
  internal_buckets as (
    select
      date_trunc(p_interval, outcome.first_recommended_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as matured_count,
      count(*) filter (where outcome.accepted_within_14_days)::bigint as accepted_count
    from internal_outcomes outcome
    where outcome.first_recommended_at >= v_start
      and outcome.first_recommended_at < v_effective_end
      and outcome.first_recommended_at <= v_generated_at - interval '14 days'
    group by 1
  ),
  onboarding_buckets as (
    select
      date_trunc(p_interval, users.created_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as matured_count,
      count(*) filter (
        where completion.completed_at >= users.created_at
          and completion.completed_at <= users.created_at + interval '14 days'
      )::bigint as completed_count
    from included_users users
    left join completion on completion.user_id = users.user_id
    where users.created_at >= v_start
      and users.created_at < v_effective_end
      and users.created_at <= v_generated_at - interval '14 days'
    group by 1
  ),
  stage_buckets as (
    select
      bucket.bucket_start,
      count(distinct stage.talent_id) filter (
        where stage.pending_at >= bucket.start_at and stage.pending_at < bucket.end_at
      )::bigint as pending_count,
      count(distinct stage.talent_id) filter (
        where stage.connected_at >= bucket.start_at and stage.connected_at < bucket.end_at
      )::bigint as connected_count
    from bucket_bounds bucket
    left join pair_stage_first stage
      on (stage.pending_at >= bucket.start_at and stage.pending_at < bucket.end_at)
      or (stage.connected_at >= bucket.start_at and stage.connected_at < bucket.end_at)
    group by bucket.bucket_start
  ),
  exposure_buckets as (
    select
      bucket.bucket_start,
      coalesce(
        sum(
          extract(epoch from bucket.end_at - greatest(bucket.start_at, talent.completed_at))
        ) / 86400.0 / 90.0,
        0
      )::numeric as talent_quarter_equivalents
    from bucket_bounds bucket
    left join ready_talents talent
      on talent.completed_at < bucket.end_at
      and greatest(bucket.start_at, talent.completed_at) < bucket.end_at
    group by bucket.bucket_start
  ),
  trend_json as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'averageSentCharactersPerSender', message.character_count / nullif(message.sender_count, 0),
          'averageSentMessagesPerSender', message.message_count::numeric / nullif(message.sender_count, 0),
          'bucketStart', bucket.bucket_start::text,
          'connectedTalentCount', coalesce(stage.connected_count, 0),
          'fullLabel', case p_interval
            when 'day' then bucket.bucket_start::text
            when 'week' then to_char(bucket.bucket_start, 'MM.DD') || ' - ' || to_char(bucket.bucket_start + 6, 'MM.DD')
            else to_char(bucket.bucket_start, 'YYYY.MM')
          end,
          'interactionTalentCount', coalesce(interaction.talent_count, 0),
          'internalAcceptanceRate', internal.accepted_count::numeric / nullif(internal.matured_count, 0),
          'label', case p_interval
            when 'month' then to_char(bucket.bucket_start, 'YYYY.MM')
            else to_char(bucket.bucket_start, 'MM.DD')
          end,
          'onboardingCompletionRate', onboarding.completed_count::numeric / nullif(onboarding.matured_count, 0),
          'pendingConnectionTalentCount', coalesce(stage.pending_count, 0),
          'recommendationDecisionAcceptanceRate', decision.accepted_count::numeric / nullif(coalesce(decision.accepted_count, 0) + coalesce(decision.rejected_count, 0), 0),
          'serviceReadyTalentQuarterEquivalents', exposure.talent_quarter_equivalents,
          'verifiedConnectionYieldPer100TalentQuarters', coalesce(stage.connected_count, 0)::numeric * 100 / nullif(exposure.talent_quarter_equivalents, 0)
        )
        order by bucket.bucket_start
      ),
      '[]'::jsonb
    ) as value
    from bucket_bounds bucket
    left join message_buckets message using (bucket_start)
    left join interaction_buckets interaction using (bucket_start)
    left join decision_buckets decision using (bucket_start)
    left join internal_buckets internal using (bucket_start)
    left join onboarding_buckets onboarding using (bucket_start)
    left join stage_buckets stage using (bucket_start)
    left join exposure_buckets exposure using (bucket_start)
  ),
  selected_days as materialized (
    select series.local_start::date as activity_date
    from generate_series(
      date_trunc('day', v_start at time zone 'Asia/Seoul'),
      date_trunc('day', (v_effective_end - interval '1 microsecond') at time zone 'Asia/Seoul'),
      interval '1 day'
    ) series(local_start)
    where v_effective_end > v_start
  ),
  daily_activity_counts as (
    select
      date_trunc('day', activity.occurred_at at time zone 'Asia/Seoul')::date as activity_date,
      count(distinct activity.user_id)::bigint as talent_count
    from activity_events activity
    where activity.occurred_at >= v_start
      and activity.occurred_at < v_effective_end
    group by 1
  ),
  daily_activity_json as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'activeTalentCount', coalesce(activity.talent_count, 0),
          'date', day.activity_date::text,
          'fullLabel', day.activity_date::text,
          'label', to_char(day.activity_date, 'MM.DD')
        )
        order by day.activity_date
      ),
      '[]'::jsonb
    ) as value
    from selected_days day
    left join daily_activity_counts activity using (activity_date)
  ),
  selected_weeks as materialized (
    select series.local_start::date as cohort_start
    from generate_series(
      date_trunc('week', v_start at time zone 'Asia/Seoul'),
      date_trunc('week', (v_effective_end - interval '1 microsecond') at time zone 'Asia/Seoul'),
      interval '7 days'
    ) series(local_start)
    where v_effective_end > v_start
  ),
  weekly_activity as materialized (
    select distinct
      date_trunc('week', activity.occurred_at at time zone 'Asia/Seoul')::date as cohort_start,
      activity.user_id
    from activity_events activity
  ),
  weekly_counts as (
    select activity.cohort_start, count(*)::bigint as talent_count
    from weekly_activity activity
    group by activity.cohort_start
  ),
  weekly_retained as (
    select
      current_activity.cohort_start,
      count(*)::bigint as talent_count
    from weekly_activity current_activity
    join weekly_activity previous_activity
      on previous_activity.user_id = current_activity.user_id
      and previous_activity.cohort_start = current_activity.cohort_start - 7
    group by current_activity.cohort_start
  ),
  retention_json as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'activeTalentCount', coalesce(current_count.talent_count, 0),
          'cohortStart', week.cohort_start::text,
          'fullLabel', to_char(week.cohort_start, 'MM.DD') || ' - ' || to_char(week.cohort_start + 6, 'MM.DD'),
          'label', to_char(week.cohort_start, 'MM.DD'),
          'retentionBaseTalentCount', coalesce(previous_count.talent_count, 0),
          'retentionRate', case
            when (week.cohort_start + 7)::timestamp at time zone 'Asia/Seoul' > v_effective_end then null
            else retained.talent_count::numeric / nullif(previous_count.talent_count, 0)
          end,
          'retainedTalentCount', coalesce(retained.talent_count, 0)
        )
        order by week.cohort_start
      ),
      '[]'::jsonb
    ) as value
    from selected_weeks week
    left join weekly_counts current_count on current_count.cohort_start = week.cohort_start
    left join weekly_counts previous_count on previous_count.cohort_start = week.cohort_start - 7
    left join weekly_retained retained on retained.cohort_start = week.cohort_start
  )
  select jsonb_build_object(
    'comparison', (select value from period_json where period_key = 'comparison'),
    'filters', jsonb_build_object(
      'from', v_from::text,
      'interval', p_interval,
      'to', v_to::text
    ),
    'generatedAt', to_char(v_generated_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'),
    'dailyActivity', (select value from daily_activity_json),
    'retention', (select value from retention_json),
    'sourceLimitReached', false,
    'summary', (select value from period_json where period_key = 'current'),
    'trend', (select value from trend_json)
  )
  into v_result;

  return v_result;
end;
$function$;

-- get_ops_talent_metrics_conversion_v1: 20261113064102_ops_metrics_feedback_and_weekday_activity.sql
CREATE OR REPLACE FUNCTION public.get_ops_talent_metrics_conversion_v1(p_from date, p_to date, p_interval text DEFAULT 'week'::text, p_excluded_email_terms text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := least(p_from, p_to);
  v_to date := greatest(p_from, p_to);
  v_start timestamptz;
  v_requested_end timestamptz;
  v_effective_end timestamptz;
  v_duration interval;
  v_comparison_start timestamptz;
  v_generated_at timestamptz := clock_timestamp();
  v_result jsonb;
begin
  if p_from is null or p_to is null then
    raise exception 'from and to are required';
  end if;
  if v_to - v_from + 1 > 366 then
    raise exception 'date range cannot exceed 366 days';
  end if;
  if p_interval not in ('day', 'week', 'month') then
    raise exception 'interval must be day, week, or month';
  end if;

  v_start := v_from::timestamp at time zone 'Asia/Seoul';
  v_requested_end := (v_to + 1)::timestamp at time zone 'Asia/Seoul';
  v_effective_end := greatest(v_start, least(v_requested_end, v_generated_at));
  v_duration := v_requested_end - v_start;
  v_comparison_start := v_start - v_duration;

  with
  included_users as materialized (
    select users.user_id, users.created_at
    from public.talent_users users
    where users.deleted_at is null
      and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
      and not exists (
        select 1
        from unnest(coalesce(p_excluded_email_terms, '{}'::text[])) term(value)
        where nullif(btrim(term.value), '') is not null
          and position(lower(btrim(term.value)) in lower(coalesce(users.email, ''))) > 0
      )
  ),
  internal_roles as materialized (
    select role.role_id
    from public.company_roles role
    where lower(coalesce(role.source_type, '')) = 'internal'
      and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true'
  ),
  test_only_roles as materialized (
    select role.role_id
    from public.company_roles role
    where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
  ),
  event_completion as materialized (
    select event.talent_id as user_id, min(event.created_at) as completed_at
    from public.talent_activity_events event
    join included_users users on users.user_id = event.talent_id
    where event.event_type = 'onboarding_completed'
    group by event.talent_id
  ),
  completion as materialized (
    select
      setting.user_id,
      coalesce(event.completed_at, setting.updated_at) as completed_at
    from public.talent_setting setting
    join included_users users on users.user_id = setting.user_id
    left join event_completion event on event.user_id = setting.user_id
    where setting.is_onboarding_done is true
  ),
  ready_talents as materialized (
    select completion.user_id, completion.completed_at
    from completion
    join public.talent_setting setting on setting.user_id = completion.user_id
    where lower(coalesce(setting.profile_visibility, '')) <> 'dont_share'
  ),
  feedback_decisions as materialized (
    select recommendation.id,
      recommendation.talent_id,
      recommendation.role_id,
      case
        when lower(btrim(recommendation.feedback)) in ('like', 'positive') then 'accepted'
        else 'rejected'
      end as decision,
      coalesce(recommendation.feedback_at, recommendation.updated_at) as decided_at
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    where lower(btrim(coalesce(recommendation.feedback, ''))) in (
      'like', 'positive', 'dislike', 'negative'
    )
      and coalesce(recommendation.feedback_at, recommendation.updated_at) >= v_comparison_start
      and not exists (
        select 1
        from test_only_roles test_role
        where test_role.role_id = recommendation.role_id
      )
  ),
  latest_decisions as materialized (
    select distinct on (decision.talent_id, decision.role_id)
      decision.talent_id, decision.role_id, decision.decision, decision.decided_at
    from feedback_decisions decision
    order by decision.talent_id, decision.role_id, decision.decided_at desc, decision.id desc
  ),
  internal_pairs as materialized (
    select
      recommendation.talent_id,
      recommendation.role_id,
      min(recommendation.recommended_at) as first_recommended_at
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    join internal_roles role on role.role_id = recommendation.role_id
    where recommendation.recommended_at < v_effective_end
    group by recommendation.talent_id, recommendation.role_id
    having min(recommendation.recommended_at) >= v_comparison_start
  ),
  internal_outcomes as materialized (
    select
      pair.talent_id,
      pair.role_id,
      pair.first_recommended_at,
      decision.decision = 'accepted'
        and decision.decided_at >= pair.first_recommended_at
        and decision.decided_at <= pair.first_recommended_at + interval '14 days'
        as accepted_within_14_days
    from internal_pairs pair
    left join latest_decisions decision
      on decision.talent_id = pair.talent_id
      and decision.role_id = pair.role_id
  ),
  stage_events as materialized (
    select
      progress.talent_id,
      progress.role_id,
      case
        when lower(btrim(coalesce(progress.metadata ->> 'stage', ''))) like 'custom:%' then 'custom'
        else lower(btrim(coalesce(progress.metadata ->> 'stage', '')))
      end as stage,
      progress.created_at as occurred_at
    from public.talent_progress progress
    join included_users users on users.user_id = progress.talent_id
    join internal_roles role on role.role_id = progress.role_id
    where progress.kind = 'org_stage_change'
      and progress.created_at < v_effective_end

    union all

    select
      tag.talent_id,
      tag.opportunity_id,
      case
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:연결대기' then 'pending_connection'
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:연결됨' then 'connected'
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:최종오퍼' then 'final_offer'
        when regexp_replace(tag.tag, '\s+', '', 'g') like '내부단계:%' then 'custom'
        else null
      end,
      tag.updated_at
    from public.talent_opportunity_tag tag
    join included_users users on users.user_id = tag.talent_id
    join internal_roles role on role.role_id = tag.opportunity_id
    where tag.updated_at < v_effective_end
  ),
  pair_stage_first as materialized (
    select
      stage.talent_id,
      stage.role_id,
      min(stage.occurred_at) filter (where stage.stage = 'pending_connection') as pending_at,
      min(stage.occurred_at) filter (
        where stage.stage in ('connected', 'final_offer', 'custom')
      ) as connected_at
    from stage_events stage
    where stage.stage is not null
    group by stage.talent_id, stage.role_id
  ),
  periods(period_key, start_at, end_at) as (
    values
      ('current'::text, v_start, v_effective_end),
      ('comparison'::text, v_comparison_start, v_start)
  ),
  period_metrics as (
    select
      period.period_key,
      (
        select count(distinct decision.talent_id)::bigint
        from feedback_decisions decision
        where decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_feedback_talent_count,
      (
        select count(*)::bigint
        from latest_decisions decision
        where decision.decision = 'accepted'
          and decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_accepted_count,
      (
        select count(*)::bigint
        from latest_decisions decision
        where decision.decision = 'rejected'
          and decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_rejected_count,
      (
        select count(*)::bigint
        from internal_outcomes outcome
        where outcome.first_recommended_at >= period.start_at
          and outcome.first_recommended_at < period.end_at
          and outcome.first_recommended_at <= v_generated_at - interval '14 days'
      ) as internal_matured_recommendation_count,
      (
        select count(*)::bigint
        from internal_outcomes outcome
        where outcome.first_recommended_at >= period.start_at
          and outcome.first_recommended_at < period.end_at
          and outcome.first_recommended_at <= v_generated_at - interval '14 days'
          and outcome.accepted_within_14_days
      ) as internal_accepted_count,
      (
        select count(*)::bigint
        from included_users users
        where users.created_at >= period.start_at
          and users.created_at < period.end_at
          and users.created_at <= v_generated_at - interval '14 days'
      ) as onboarding_matured_signup_count,
      (
        select count(*)::bigint
        from included_users users
        join completion on completion.user_id = users.user_id
        where users.created_at >= period.start_at
          and users.created_at < period.end_at
          and users.created_at <= v_generated_at - interval '14 days'
          and completion.completed_at >= users.created_at
          and completion.completed_at <= users.created_at + interval '14 days'
      ) as onboarding_completed_within_14_days_count,
      (
        select count(distinct stage.talent_id)::bigint
        from pair_stage_first stage
        where stage.pending_at >= period.start_at
          and stage.pending_at < period.end_at
      ) as pending_connection_talent_count,
      (
        select count(distinct stage.talent_id)::bigint
        from pair_stage_first stage
        where stage.connected_at >= period.start_at
          and stage.connected_at < period.end_at
      ) as connected_talent_count,
      (
        select count(*)::bigint
        from ready_talents talent
        where talent.completed_at < period.end_at
          and greatest(period.start_at, talent.completed_at) < period.end_at
      ) as service_ready_talent_count,
      (
        select coalesce(
          sum(
            extract(epoch from period.end_at - greatest(period.start_at, talent.completed_at))
          ) / 86400.0 / 90.0,
          0
        )::numeric
        from ready_talents talent
        where talent.completed_at < period.end_at
          and greatest(period.start_at, talent.completed_at) < period.end_at
      ) as service_ready_talent_quarter_equivalents
    from periods period
  ),
  period_json as (
    select
      metric.period_key,
      jsonb_build_object(
        'connectedTalentCount', metric.connected_talent_count,
        'internalAcceptedCount', metric.internal_accepted_count,
        'internalAcceptanceRate', metric.internal_accepted_count::numeric / nullif(metric.internal_matured_recommendation_count, 0),
        'internalMaturedRecommendationCount', metric.internal_matured_recommendation_count,
        'onboardingCompletedWithin14DaysCount', metric.onboarding_completed_within_14_days_count,
        'onboardingCompletionRate', metric.onboarding_completed_within_14_days_count::numeric / nullif(metric.onboarding_matured_signup_count, 0),
        'onboardingMaturedSignupCount', metric.onboarding_matured_signup_count,
        'pendingConnectionTalentCount', metric.pending_connection_talent_count,
        'recommendationAcceptRejectRatio', metric.recommendation_accepted_count::numeric / nullif(metric.recommendation_rejected_count, 0),
        'recommendationAcceptedCount', metric.recommendation_accepted_count,
        'recommendationDecisionAcceptanceRate', metric.recommendation_accepted_count::numeric / nullif(metric.recommendation_accepted_count + metric.recommendation_rejected_count, 0),
        'recommendationRejectedCount', metric.recommendation_rejected_count,
        'recommendationFeedbackTalentCount', metric.recommendation_feedback_talent_count,
        'serviceReadyTalentCount', metric.service_ready_talent_count,
        'serviceReadyTalentQuarterEquivalents', metric.service_ready_talent_quarter_equivalents,
        'verifiedConnectionYieldPer100TalentQuarters', metric.connected_talent_count::numeric * 100 / nullif(metric.service_ready_talent_quarter_equivalents, 0)
      ) as value
    from period_metrics metric
  ),
  bucket_bounds as materialized (
    select
      series.local_start::date as bucket_start,
      greatest(v_start, series.local_start at time zone 'Asia/Seoul') as start_at,
      least(
        v_effective_end,
        (series.local_start + case p_interval
          when 'day' then interval '1 day'
          when 'week' then interval '7 days'
          else interval '1 month'
        end) at time zone 'Asia/Seoul'
      ) as end_at
    from generate_series(
      date_trunc(p_interval, v_start at time zone 'Asia/Seoul'),
      date_trunc(p_interval, (v_effective_end - interval '1 microsecond') at time zone 'Asia/Seoul'),
      case p_interval
        when 'day' then interval '1 day'
        when 'week' then interval '7 days'
        else interval '1 month'
      end
    ) series(local_start)
    where v_effective_end > v_start
  ),
  recommendation_buckets as (
    select
      date_trunc(p_interval, recommendation.recommended_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as recommendation_count,
      count(*) filter (where internal_role.role_id is not null)::bigint as internal_recommendation_count
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    left join internal_roles internal_role on internal_role.role_id = recommendation.role_id
    where recommendation.recommended_at >= v_start
      and recommendation.recommended_at < v_effective_end
      and not exists (
        select 1
        from test_only_roles test_role
        where test_role.role_id = recommendation.role_id
      )
    group by 1
  ),
  decision_buckets as (
    select
      date_trunc(p_interval, decision.decided_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*) filter (where decision.decision = 'accepted')::bigint as accepted_count,
      count(*) filter (where decision.decision = 'rejected')::bigint as rejected_count
    from latest_decisions decision
    where decision.decided_at >= v_start
      and decision.decided_at < v_effective_end
    group by 1
  ),
  feedback_buckets as (
    select date_trunc(p_interval, decision.decided_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(distinct decision.talent_id)::bigint as talent_count
    from feedback_decisions decision
    where decision.decided_at >= v_start and decision.decided_at < v_effective_end
    group by 1
  ),
  internal_buckets as (
    select
      date_trunc(p_interval, outcome.first_recommended_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as matured_count,
      count(*) filter (where outcome.accepted_within_14_days)::bigint as accepted_count
    from internal_outcomes outcome
    where outcome.first_recommended_at >= v_start
      and outcome.first_recommended_at < v_effective_end
      and outcome.first_recommended_at <= v_generated_at - interval '14 days'
    group by 1
  ),
  onboarding_buckets as (
    select
      date_trunc(p_interval, users.created_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as matured_count,
      count(*) filter (
        where completion.completed_at >= users.created_at
          and completion.completed_at <= users.created_at + interval '14 days'
      )::bigint as completed_count
    from included_users users
    left join completion on completion.user_id = users.user_id
    where users.created_at >= v_start
      and users.created_at < v_effective_end
      and users.created_at <= v_generated_at - interval '14 days'
    group by 1
  ),
  stage_buckets as (
    select
      bucket.bucket_start,
      count(distinct stage.talent_id) filter (
        where stage.pending_at >= bucket.start_at and stage.pending_at < bucket.end_at
      )::bigint as pending_count,
      count(distinct stage.talent_id) filter (
        where stage.connected_at >= bucket.start_at and stage.connected_at < bucket.end_at
      )::bigint as connected_count
    from bucket_bounds bucket
    left join pair_stage_first stage
      on (stage.pending_at >= bucket.start_at and stage.pending_at < bucket.end_at)
      or (stage.connected_at >= bucket.start_at and stage.connected_at < bucket.end_at)
    group by bucket.bucket_start
  ),
  exposure_buckets as (
    select
      bucket.bucket_start,
      coalesce(
        sum(
          extract(epoch from bucket.end_at - greatest(bucket.start_at, talent.completed_at))
        ) / 86400.0 / 90.0,
        0
      )::numeric as talent_quarter_equivalents
    from bucket_bounds bucket
    left join ready_talents talent
      on talent.completed_at < bucket.end_at
      and greatest(bucket.start_at, talent.completed_at) < bucket.end_at
    group by bucket.bucket_start
  ),
  trend_json as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'bucketStart', bucket.bucket_start::text,
          'connectedTalentCount', coalesce(stage.connected_count, 0),
          'fullLabel', case p_interval
            when 'day' then bucket.bucket_start::text
            when 'week' then to_char(bucket.bucket_start, 'MM.DD') || ' - ' || to_char(bucket.bucket_start + 6, 'MM.DD')
            else to_char(bucket.bucket_start, 'YYYY.MM')
          end,
          'internalRecommendationCount', coalesce(recommendation.internal_recommendation_count, 0),
          'internalAcceptanceRate', internal.accepted_count::numeric / nullif(internal.matured_count, 0),
          'label', case p_interval
            when 'month' then to_char(bucket.bucket_start, 'YYYY.MM')
            else to_char(bucket.bucket_start, 'MM.DD')
          end,
          'onboardingCompletionRate', onboarding.completed_count::numeric / nullif(onboarding.matured_count, 0),
          'pendingConnectionTalentCount', coalesce(stage.pending_count, 0),
          'recommendationAcceptRejectRatio', decision.accepted_count::numeric / nullif(decision.rejected_count, 0),
          'recommendationAcceptedCount', coalesce(decision.accepted_count, 0),
          'recommendationCount', coalesce(recommendation.recommendation_count, 0),
          'recommendationDecisionAcceptanceRate', decision.accepted_count::numeric / nullif(coalesce(decision.accepted_count, 0) + coalesce(decision.rejected_count, 0), 0),
          'recommendationRejectedCount', coalesce(decision.rejected_count, 0),
          'recommendationFeedbackTalentCount', coalesce(feedback.talent_count, 0),
          'serviceReadyTalentQuarterEquivalents', exposure.talent_quarter_equivalents,
          'verifiedConnectionYieldPer100TalentQuarters', coalesce(stage.connected_count, 0)::numeric * 100 / nullif(exposure.talent_quarter_equivalents, 0)
        )
        order by bucket.bucket_start
      ),
      '[]'::jsonb
    ) as value
    from bucket_bounds bucket
    left join recommendation_buckets recommendation using (bucket_start)
    left join decision_buckets decision using (bucket_start)
    left join feedback_buckets feedback using (bucket_start)
    left join internal_buckets internal using (bucket_start)
    left join onboarding_buckets onboarding using (bucket_start)
    left join stage_buckets stage using (bucket_start)
    left join exposure_buckets exposure using (bucket_start)
  )
  select jsonb_build_object(
    'comparison', (select value from period_json where period_key = 'comparison'),
    'filters', jsonb_build_object(
      'from', v_from::text,
      'interval', p_interval,
      'to', v_to::text
    ),
    'generatedAt', to_char(v_generated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'sourceLimitReached', false,
    'summary', (select value from period_json where period_key = 'current'),
    'trend', (select value from trend_json)
  ) into v_result;

  return v_result;
end;
$function$;

-- get_ops_talent_metrics_conversion_v2: 20261123100000_ops_conversion_metrics_v2_all_signups.sql
CREATE OR REPLACE FUNCTION public.get_ops_talent_metrics_conversion_v2(p_from date, p_to date, p_interval text DEFAULT 'week'::text, p_excluded_email_terms text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := least(p_from, p_to);
  v_to date := greatest(p_from, p_to);
  v_start timestamptz;
  v_requested_end timestamptz;
  v_effective_end timestamptz;
  v_duration interval;
  v_comparison_start timestamptz;
  v_generated_at timestamptz := clock_timestamp();
  v_result jsonb;
begin
  if p_from is null or p_to is null then
    raise exception 'from and to are required';
  end if;
  if v_to - v_from + 1 > 366 then
    raise exception 'date range cannot exceed 366 days';
  end if;
  if p_interval not in ('day', 'week', 'month') then
    raise exception 'interval must be day, week, or month';
  end if;

  v_start := v_from::timestamp at time zone 'Asia/Seoul';
  v_requested_end := (v_to + 1)::timestamp at time zone 'Asia/Seoul';
  v_effective_end := greatest(v_start, least(v_requested_end, v_generated_at));
  v_duration := v_requested_end - v_start;
  v_comparison_start := v_start - v_duration;

  with
  included_users as materialized (
    select users.user_id, users.created_at
    from public.talent_users users
    where users.deleted_at is null
      and split_part(lower(coalesce(users.email, '')), '@', 2) <> 'matchharper.com'
      and not exists (
        select 1
        from unnest(coalesce(p_excluded_email_terms, '{}'::text[])) term(value)
        where nullif(btrim(term.value), '') is not null
          and position(lower(btrim(term.value)) in lower(coalesce(users.email, ''))) > 0
      )
  ),
  internal_roles as materialized (
    select role.role_id
    from public.company_roles role
    where lower(coalesce(role.source_type, '')) = 'internal'
      and lower(coalesce(role.information ->> 'testOnly', 'false')) <> 'true'
  ),
  test_only_roles as materialized (
    select role.role_id
    from public.company_roles role
    where lower(coalesce(role.information ->> 'testOnly', 'false')) = 'true'
  ),
  event_completion as materialized (
    select event.talent_id as user_id, min(event.created_at) as completed_at
    from public.talent_activity_events event
    join included_users users on users.user_id = event.talent_id
    where event.event_type = 'onboarding_completed'
    group by event.talent_id
  ),
  completion as materialized (
    select
      setting.user_id,
      coalesce(event.completed_at, setting.updated_at) as completed_at
    from public.talent_setting setting
    join included_users users on users.user_id = setting.user_id
    left join event_completion event on event.user_id = setting.user_id
    where setting.is_onboarding_done is true
  ),
  ready_talents as materialized (
    select completion.user_id, completion.completed_at
    from completion
    join public.talent_setting setting on setting.user_id = completion.user_id
    where lower(coalesce(setting.profile_visibility, '')) <> 'dont_share'
  ),
  feedback_decisions as materialized (
    select recommendation.id,
      recommendation.talent_id,
      recommendation.role_id,
      case
        when lower(btrim(recommendation.feedback)) in ('like', 'positive') then 'accepted'
        else 'rejected'
      end as decision,
      coalesce(recommendation.feedback_at, recommendation.updated_at) as decided_at
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    where lower(btrim(coalesce(recommendation.feedback, ''))) in (
      'like', 'positive', 'dislike', 'negative'
    )
      and coalesce(recommendation.feedback_at, recommendation.updated_at) >= v_comparison_start
      and not exists (
        select 1
        from test_only_roles test_role
        where test_role.role_id = recommendation.role_id
      )
  ),
  latest_decisions as materialized (
    select distinct on (decision.talent_id, decision.role_id)
      decision.talent_id, decision.role_id, decision.decision, decision.decided_at
    from feedback_decisions decision
    order by decision.talent_id, decision.role_id, decision.decided_at desc, decision.id desc
  ),
  internal_pairs as materialized (
    select
      recommendation.talent_id,
      recommendation.role_id,
      min(recommendation.recommended_at) as first_recommended_at
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    join internal_roles role on role.role_id = recommendation.role_id
    where recommendation.recommended_at < v_effective_end
    group by recommendation.talent_id, recommendation.role_id
    having min(recommendation.recommended_at) >= v_comparison_start
  ),
  internal_outcomes as materialized (
    select
      pair.talent_id,
      pair.role_id,
      pair.first_recommended_at,
      decision.decision = 'accepted'
        and decision.decided_at >= pair.first_recommended_at
        and decision.decided_at <= pair.first_recommended_at + interval '14 days'
        as accepted_within_14_days
    from internal_pairs pair
    left join latest_decisions decision
      on decision.talent_id = pair.talent_id
      and decision.role_id = pair.role_id
  ),
  stage_events as materialized (
    select
      progress.talent_id,
      progress.role_id,
      case
        when lower(btrim(coalesce(progress.metadata ->> 'stage', ''))) like 'custom:%' then 'custom'
        else lower(btrim(coalesce(progress.metadata ->> 'stage', '')))
      end as stage,
      progress.created_at as occurred_at
    from public.talent_progress progress
    join included_users users on users.user_id = progress.talent_id
    join internal_roles role on role.role_id = progress.role_id
    where progress.kind = 'org_stage_change'
      and progress.created_at < v_effective_end

    union all

    select
      tag.talent_id,
      tag.opportunity_id,
      case
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:연결대기' then 'pending_connection'
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:연결됨' then 'connected'
        when regexp_replace(tag.tag, '\s+', '', 'g') = '내부:최종오퍼' then 'final_offer'
        when regexp_replace(tag.tag, '\s+', '', 'g') like '내부단계:%' then 'custom'
        else null
      end,
      tag.updated_at
    from public.talent_opportunity_tag tag
    join included_users users on users.user_id = tag.talent_id
    join internal_roles role on role.role_id = tag.opportunity_id
    where tag.updated_at < v_effective_end
  ),
  pair_stage_first as materialized (
    select
      stage.talent_id,
      stage.role_id,
      min(stage.occurred_at) filter (where stage.stage = 'pending_connection') as pending_at,
      min(stage.occurred_at) filter (
        where stage.stage in ('connected', 'final_offer', 'custom')
      ) as connected_at
    from stage_events stage
    where stage.stage is not null
    group by stage.talent_id, stage.role_id
  ),
  periods(period_key, start_at, end_at) as (
    values
      ('current'::text, v_start, v_effective_end),
      ('comparison'::text, v_comparison_start, v_start)
  ),
  period_metrics as (
    select
      period.period_key,
      (
        select count(distinct decision.talent_id)::bigint
        from feedback_decisions decision
        where decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_feedback_talent_count,
      (
        select count(*)::bigint
        from latest_decisions decision
        where decision.decision = 'accepted'
          and decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_accepted_count,
      (
        select count(*)::bigint
        from latest_decisions decision
        where decision.decision = 'rejected'
          and decision.decided_at >= period.start_at
          and decision.decided_at < period.end_at
      ) as recommendation_rejected_count,
      (
        select count(*)::bigint
        from internal_outcomes outcome
        where outcome.first_recommended_at >= period.start_at
          and outcome.first_recommended_at < period.end_at
      ) as internal_recommendation_pair_count,
      (
        select count(*)::bigint
        from internal_outcomes outcome
        where outcome.first_recommended_at >= period.start_at
          and outcome.first_recommended_at < period.end_at
          and outcome.accepted_within_14_days
      ) as internal_accepted_count,
      (
        select count(*)::bigint
        from included_users users
        where users.created_at >= period.start_at
          and users.created_at < period.end_at
      ) as onboarding_signup_count,
      (
        select count(*)::bigint
        from included_users users
        join completion on completion.user_id = users.user_id
        where users.created_at >= period.start_at
          and users.created_at < period.end_at
          and completion.completed_at >= users.created_at
          and completion.completed_at <= users.created_at + interval '14 days'
      ) as onboarding_completed_within_14_days_count,
      (
        select count(distinct stage.talent_id)::bigint
        from pair_stage_first stage
        where stage.pending_at >= period.start_at
          and stage.pending_at < period.end_at
      ) as pending_connection_talent_count,
      (
        select count(distinct stage.talent_id)::bigint
        from pair_stage_first stage
        where stage.connected_at >= period.start_at
          and stage.connected_at < period.end_at
      ) as connected_talent_count,
      (
        select count(*)::bigint
        from ready_talents talent
        where talent.completed_at < period.end_at
          and greatest(period.start_at, talent.completed_at) < period.end_at
      ) as service_ready_talent_count,
      (
        select coalesce(
          sum(
            extract(epoch from period.end_at - greatest(period.start_at, talent.completed_at))
          ) / 86400.0 / 90.0,
          0
        )::numeric
        from ready_talents talent
        where talent.completed_at < period.end_at
          and greatest(period.start_at, talent.completed_at) < period.end_at
      ) as service_ready_talent_quarter_equivalents
    from periods period
  ),
  period_json as (
    select
      metric.period_key,
      jsonb_build_object(
        'connectedTalentCount', metric.connected_talent_count,
        'internalAcceptedCount', metric.internal_accepted_count,
        'internalAcceptanceRate', metric.internal_accepted_count::numeric / nullif(metric.internal_recommendation_pair_count, 0),
        'internalRecommendationPairCount', metric.internal_recommendation_pair_count,
        'onboardingCompletedWithin14DaysCount', metric.onboarding_completed_within_14_days_count,
        'onboardingCompletionRate', metric.onboarding_completed_within_14_days_count::numeric / nullif(metric.onboarding_signup_count, 0),
        'onboardingSignupCount', metric.onboarding_signup_count,
        'pendingConnectionTalentCount', metric.pending_connection_talent_count,
        'recommendationAcceptRejectRatio', metric.recommendation_accepted_count::numeric / nullif(metric.recommendation_rejected_count, 0),
        'recommendationAcceptedCount', metric.recommendation_accepted_count,
        'recommendationDecisionAcceptanceRate', metric.recommendation_accepted_count::numeric / nullif(metric.recommendation_accepted_count + metric.recommendation_rejected_count, 0),
        'recommendationRejectedCount', metric.recommendation_rejected_count,
        'recommendationFeedbackTalentCount', metric.recommendation_feedback_talent_count,
        'serviceReadyTalentCount', metric.service_ready_talent_count,
        'serviceReadyTalentQuarterEquivalents', metric.service_ready_talent_quarter_equivalents,
        'verifiedConnectionYieldPer100TalentQuarters', metric.connected_talent_count::numeric * 100 / nullif(metric.service_ready_talent_quarter_equivalents, 0)
      ) as value
    from period_metrics metric
  ),
  bucket_bounds as materialized (
    select
      series.local_start::date as bucket_start,
      greatest(v_start, series.local_start at time zone 'Asia/Seoul') as start_at,
      least(
        v_effective_end,
        (series.local_start + case p_interval
          when 'day' then interval '1 day'
          when 'week' then interval '7 days'
          else interval '1 month'
        end) at time zone 'Asia/Seoul'
      ) as end_at
    from generate_series(
      date_trunc(p_interval, v_start at time zone 'Asia/Seoul'),
      date_trunc(p_interval, (v_effective_end - interval '1 microsecond') at time zone 'Asia/Seoul'),
      case p_interval
        when 'day' then interval '1 day'
        when 'week' then interval '7 days'
        else interval '1 month'
      end
    ) series(local_start)
    where v_effective_end > v_start
  ),
  recommendation_buckets as (
    select
      date_trunc(p_interval, recommendation.recommended_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as recommendation_count,
      count(*) filter (where internal_role.role_id is not null)::bigint as internal_recommendation_count
    from public.talent_opportunity_recommendation recommendation
    join included_users users on users.user_id = recommendation.talent_id
    left join internal_roles internal_role on internal_role.role_id = recommendation.role_id
    where recommendation.recommended_at >= v_start
      and recommendation.recommended_at < v_effective_end
      and not exists (
        select 1
        from test_only_roles test_role
        where test_role.role_id = recommendation.role_id
      )
    group by 1
  ),
  decision_buckets as (
    select
      date_trunc(p_interval, decision.decided_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*) filter (where decision.decision = 'accepted')::bigint as accepted_count,
      count(*) filter (where decision.decision = 'rejected')::bigint as rejected_count
    from latest_decisions decision
    where decision.decided_at >= v_start
      and decision.decided_at < v_effective_end
    group by 1
  ),
  feedback_buckets as (
    select date_trunc(p_interval, decision.decided_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(distinct decision.talent_id)::bigint as talent_count
    from feedback_decisions decision
    where decision.decided_at >= v_start and decision.decided_at < v_effective_end
    group by 1
  ),
  internal_buckets as (
    select
      date_trunc(p_interval, outcome.first_recommended_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as pair_count,
      count(*) filter (where outcome.accepted_within_14_days)::bigint as accepted_count
    from internal_outcomes outcome
    where outcome.first_recommended_at >= v_start
      and outcome.first_recommended_at < v_effective_end
    group by 1
  ),
  onboarding_buckets as (
    select
      date_trunc(p_interval, users.created_at at time zone 'Asia/Seoul')::date as bucket_start,
      count(*)::bigint as signup_count,
      count(*) filter (
        where completion.completed_at >= users.created_at
          and completion.completed_at <= users.created_at + interval '14 days'
      )::bigint as completed_count
    from included_users users
    left join completion on completion.user_id = users.user_id
    where users.created_at >= v_start
      and users.created_at < v_effective_end
    group by 1
  ),
  stage_buckets as (
    select
      bucket.bucket_start,
      count(distinct stage.talent_id) filter (
        where stage.pending_at >= bucket.start_at and stage.pending_at < bucket.end_at
      )::bigint as pending_count,
      count(distinct stage.talent_id) filter (
        where stage.connected_at >= bucket.start_at and stage.connected_at < bucket.end_at
      )::bigint as connected_count
    from bucket_bounds bucket
    left join pair_stage_first stage
      on (stage.pending_at >= bucket.start_at and stage.pending_at < bucket.end_at)
      or (stage.connected_at >= bucket.start_at and stage.connected_at < bucket.end_at)
    group by bucket.bucket_start
  ),
  exposure_buckets as (
    select
      bucket.bucket_start,
      coalesce(
        sum(
          extract(epoch from bucket.end_at - greatest(bucket.start_at, talent.completed_at))
        ) / 86400.0 / 90.0,
        0
      )::numeric as talent_quarter_equivalents
    from bucket_bounds bucket
    left join ready_talents talent
      on talent.completed_at < bucket.end_at
      and greatest(bucket.start_at, talent.completed_at) < bucket.end_at
    group by bucket.bucket_start
  ),
  trend_json as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'bucketStart', bucket.bucket_start::text,
          'connectedTalentCount', coalesce(stage.connected_count, 0),
          'fullLabel', case p_interval
            when 'day' then bucket.bucket_start::text
            when 'week' then to_char(bucket.bucket_start, 'MM.DD') || ' - ' || to_char(bucket.bucket_start + 6, 'MM.DD')
            else to_char(bucket.bucket_start, 'YYYY.MM')
          end,
          'internalRecommendationCount', coalesce(recommendation.internal_recommendation_count, 0),
          'internalAcceptanceRate', internal.accepted_count::numeric / nullif(internal.pair_count, 0),
          'label', case p_interval
            when 'month' then to_char(bucket.bucket_start, 'YYYY.MM')
            else to_char(bucket.bucket_start, 'MM.DD')
          end,
          'onboardingCompletionRate', onboarding.completed_count::numeric / nullif(onboarding.signup_count, 0),
          'pendingConnectionTalentCount', coalesce(stage.pending_count, 0),
          'recommendationAcceptRejectRatio', decision.accepted_count::numeric / nullif(decision.rejected_count, 0),
          'recommendationAcceptedCount', coalesce(decision.accepted_count, 0),
          'recommendationCount', coalesce(recommendation.recommendation_count, 0),
          'recommendationDecisionAcceptanceRate', decision.accepted_count::numeric / nullif(coalesce(decision.accepted_count, 0) + coalesce(decision.rejected_count, 0), 0),
          'recommendationRejectedCount', coalesce(decision.rejected_count, 0),
          'recommendationFeedbackTalentCount', coalesce(feedback.talent_count, 0),
          'serviceReadyTalentQuarterEquivalents', exposure.talent_quarter_equivalents,
          'verifiedConnectionYieldPer100TalentQuarters', coalesce(stage.connected_count, 0)::numeric * 100 / nullif(exposure.talent_quarter_equivalents, 0)
        )
        order by bucket.bucket_start
      ),
      '[]'::jsonb
    ) as value
    from bucket_bounds bucket
    left join recommendation_buckets recommendation using (bucket_start)
    left join decision_buckets decision using (bucket_start)
    left join feedback_buckets feedback using (bucket_start)
    left join internal_buckets internal using (bucket_start)
    left join onboarding_buckets onboarding using (bucket_start)
    left join stage_buckets stage using (bucket_start)
    left join exposure_buckets exposure using (bucket_start)
  )
  select jsonb_build_object(
    'comparison', (select value from period_json where period_key = 'comparison'),
    'filters', jsonb_build_object(
      'from', v_from::text,
      'interval', p_interval,
      'to', v_to::text
    ),
    'generatedAt', to_char(v_generated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'sourceLimitReached', false,
    'summary', (select value from period_json where period_key = 'current'),
    'trend', (select value from trend_json)
  ) into v_result;

  return v_result;
end;
$function$;

-- request_company_intro_without_billing_v1: 20261117100000_share_link_free_intro.sql
CREATE OR REPLACE FUNCTION public.request_company_intro_without_billing_v1(p_intro_candidate_id uuid, p_company_workspace_id uuid, p_company_user_id uuid, p_next_stage_id uuid, p_intro_recipient_emails text[], p_company_appeal text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_now timestamptz := timezone('utc', now());
  v_intro public.company_intro_candidates%rowtype;
  v_role public.company_roles%rowtype;
  v_workspace public.company_workspace%rowtype;
  v_setting public.talent_setting%rowtype;
  v_conversation_id uuid;
  v_run_id uuid := gen_random_uuid();
  v_recommendation_id uuid := gen_random_uuid();
  v_stage text;
  v_emails text[];
  v_appeal text := nullif(btrim(coalesce(p_company_appeal, '')), '');
  v_candidate_link boolean;
begin
  if p_intro_candidate_id is null
    or p_company_workspace_id is null
    or p_company_user_id is null then
    raise exception using errcode = '22023', message = 'company_intro_missing_input';
  end if;

  if not exists (
    select 1
    from public.company_user_workspace membership
    where membership.company_user_id = p_company_user_id
      and membership.company_workspace_id = p_company_workspace_id
  ) then
    raise exception using errcode = '42501', message = 'company_intro_workspace_forbidden';
  end if;

  select intro.* into v_intro from public.company_intro_candidates intro
  where intro.id = p_intro_candidate_id and intro.company_workspace_id = p_company_workspace_id;
  if v_intro.id is null then raise exception using errcode = 'P0002', message = 'company_intro_not_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('talent-role-recommendation-change:' || v_intro.talent_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('company_talent_route:' || p_company_workspace_id::text || ':' || v_intro.talent_id::text, 0));

  select intro.* into v_intro
  from public.company_intro_candidates intro
  where intro.id = p_intro_candidate_id
    and intro.company_workspace_id = p_company_workspace_id
  for update;
  if v_intro.id is null then
    raise exception using errcode = 'P0002', message = 'company_intro_not_found';
  end if;
  if v_intro.status = 'awaiting_talent' then
    return jsonb_build_object(
      'status', 'already_requested',
      'introCandidateId', v_intro.id,
      'deliveryRunId', v_intro.delivery_run_id,
      'recommendationId', v_intro.recommendation_id
    );
  end if;
  if v_intro.status = 'closed' and v_intro.close_reason = 'route_replaced' then
    select tag.tag into v_stage from public.talent_opportunity_tag tag
      where tag.talent_id = v_intro.talent_id and tag.opportunity_id = v_intro.role_id
        and (tag.tag like '내부:%' or tag.tag like '내부단계:%')
      order by tag.updated_at desc, tag.created_at desc, tag.id desc limit 1;
    return jsonb_build_object('status','already_in_pipeline','introCandidateId',v_intro.id,
      'roleId',v_intro.role_id,'talentId',v_intro.talent_id,'stageTag',v_stage,
      'candidateAcceptedAt',v_intro.talent_decision_at,'newIntroCreated',false);
  end if;
  if v_intro.status <> 'ready' then
    raise exception using errcode = 'P0001', message = 'company_intro_not_requestable';
  end if;

  v_emails := array(
    select distinct lower(btrim(email))
    from unnest(coalesce(p_intro_recipient_emails, '{}'::text[])) email
    where btrim(email) <> ''
    order by lower(btrim(email))
  );
  if cardinality(v_emails) = 0
    or exists (
      select 1 from unnest(v_emails) email
      where email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    ) then
    raise exception using errcode = '22023', message = 'company_intro_invalid_recipients';
  end if;
  if v_appeal is null then
    raise exception using errcode = '22023', message = 'company_intro_appeal_required';
  end if;

  select role.* into v_role
  from public.company_roles role
  where role.role_id = v_intro.role_id
    and role.company_workspace_id = p_company_workspace_id
  for share;
  if v_role.role_id is null
    or lower(btrim(coalesce(v_role.source_type, ''))) <> 'internal'
    or lower(btrim(coalesce(v_role.status, ''))) not in ('active', 'paused', 'top_priority')
    or coalesce(v_role.is_expired, false)
    or (v_role.expires_at is not null and v_role.expires_at <= v_now)
    or not exists (
      select 1 from public.company_internal_roles internal_role
      where internal_role.role_id = v_role.role_id
    )
    or not public.company_intro_role_allows_talent_v1(
      v_role.information,
      v_intro.talent_id
    ) then
    update public.company_intro_candidates
    set status = 'closed', close_reason = 'role_closed',
        revision = revision + 1, updated_at = v_now
    where id = v_intro.id;
    return jsonb_build_object(
      'status', 'role_unavailable', 'introCandidateId', v_intro.id
    );
  end if;
  if p_next_stage_id is not null and not exists (
    select 1 from public.ops_matching_role_stages stage
    where stage.id = p_next_stage_id and stage.role_id = v_intro.role_id
  ) then
    raise exception using errcode = '22023', message = 'company_intro_next_stage_invalid';
  end if;

  select setting.* into v_setting
  from public.talent_setting setting
  join public.talent_users talent on talent.user_id = setting.user_id
  where setting.user_id = v_intro.talent_id
    and talent.deleted_at is null
  for share of setting;
  -- 후보자 링크 (#1, added 20261117100000): the candidate sent this company their application with the link and
  -- agreed to it, so their profile setting (open to matches) does not stop this card. A
  -- deleted account, no settings, unfinished onboarding and a blocked company (below) still do.
  v_candidate_link := exists(select 1 from public.company_intro_share_link_consent_v1(array[v_intro.id]));
  if v_setting.user_id is null
    or v_setting.is_onboarding_done is not true
    or (not v_candidate_link and lower(btrim(coalesce(v_setting.profile_visibility, ''))) <> 'open_to_matches') then
    return jsonb_build_object(
      'status', 'talent_unavailable', 'introCandidateId', v_intro.id
    );
  end if;

  select workspace.* into v_workspace
  from public.company_workspace workspace
  where workspace.company_workspace_id = p_company_workspace_id;
  if exists (
    select 1
    from unnest(coalesce(v_setting.blocked_companies, '{}'::text[])) blocked(name)
    where lower(btrim(blocked.name)) in (
      lower(btrim(v_workspace.company_name)),
      lower(btrim(coalesce(v_workspace.published_name, '')))
    )
  ) then
    return jsonb_build_object(
      'status', 'talent_unavailable', 'introCandidateId', v_intro.id
    );
  end if;

  select conversation.id into v_conversation_id
  from public.talent_conversations conversation
  where conversation.user_id = v_intro.talent_id
  order by conversation.updated_at desc, conversation.created_at desc
  limit 1;

  insert into public.opportunity_discovery_run (
    id, talent_id, conversation_id, run_mode, status, trigger,
    target_recommendation_count, settings_snapshot, trigger_payload,
    dedupe_key
  ) values (
    v_run_id, v_intro.talent_id, v_conversation_id, 'immediate', 'queued',
    'immediate_opportunity_requested', 1,
    jsonb_build_object(
      'getExternalRecommendation', false,
      'profileVisibility', v_setting.profile_visibility,
      'recommendationBatchSize', 1
    ),
    jsonb_build_object(
      'entryPoint', 'company_first_intro_request',
      'opportunityAgentVariant', 'new_harper_agent_v2',
      'source', 'company_first_intro_request',
      'companyIntroCandidateId', v_intro.id,
      'manualInternalRecommendation', jsonb_build_object(
        'allowRepeat', true,
        'companyAppeal', v_appeal,
        'companyIntroCandidateId', v_intro.id,
        'companyName', v_workspace.company_name,
        'reason', v_intro.selection_reason,
        'requestedAt', v_now,
        'requestedBy', p_company_user_id,
        'roleId', v_intro.role_id,
        'roleName', v_role.name,
        'source', 'company_first_intro_request',
        'type', 'company_first_intro_request'
      ),
      'recommendationPolicy', jsonb_build_object(
        'external', 'none', 'internal', 'forced_single_role'
      )
    ),
    'company_first_intro_request:' || v_intro.id::text || ':' || v_intro.revision::text
  );

  update public.company_intro_candidates
  set status = 'awaiting_talent', requested_by_company_user_id = p_company_user_id,
      requested_at = v_now, company_appeal = v_appeal,
      next_stage_id = p_next_stage_id, intro_recipient_emails = v_emails,
      delivery_run_id = v_run_id, close_reason = null,
      revision = revision + 1, updated_at = v_now
  where id = v_intro.id;

  insert into public.talent_opportunity_recommendation (
    id, discovery_run_id, evidence, fit_reasons, kind, opportunity_type,
    preference_fit, rank, role_id, talent_id, tradeoffs
  ) values (
    v_recommendation_id,v_run_id,jsonb_build_object('preFinalDelivery',true,'sourceType','internal'),
    '[]'::jsonb,'worker','intro_request','{}'::jsonb,1,v_intro.role_id,v_intro.talent_id,'[]'::jsonb
  );
  update public.company_intro_candidates set recommendation_id = v_recommendation_id
    where id = v_intro.id;

  return jsonb_build_object(
    'status', 'requested',
    'recommendationId', v_recommendation_id,
    'introCandidateId', v_intro.id,
    'deliveryRunId', v_run_id,
    'nextStageId', p_next_stage_id,
    'requestedAt', v_now
  );
end;
$function$;

-- Backfill: stop choices become a paused periodic run. Turning recommendations off and unsubscribing were the person's
-- choices: their run is paused with no marker, so only they turn it back on. status 'stopped' alone was the legacy
-- scheduler's (no reaction, email or account-age caps): the pause keeps externalPolicyPaused, which their next
-- message lifts, as the old status reset did.
do $backfill$
declare person record; item public.talent_agent_schedules; skipped int := 0; refs jsonb;
begin
  for person in
    select t.user_id,
      (t.get_external_recommendation is false or t.career_email_unsubscribed_at is not null) as chosen,
      concat_ws(', ',
        case when t.get_external_recommendation is false then 'Harper recommendations turned off' end,
        case when t.status = 'stopped' then 'status stopped' end,
        case when t.career_email_unsubscribed_at is not null then 'unsubscribed from Career email' end) as reason
    from public.talent_setting t
    where t.get_external_recommendation is false or t.status = 'stopped' or t.career_email_unsubscribed_at is not null
    order by t.user_id
  loop
    if not exists(select 1 from public.talent_agent_schedules where talent_id = person.user_id and schedule_key = 'career_check_in') then
      perform public.ensure_career_check_in(person.user_id);
    end if;
    select * into item from public.talent_agent_schedules
      where talent_id = person.user_id and schedule_key = 'career_check_in' for update;
    if not found then skipped := skipped + 1; continue; end if;
    refs := item.target_refs - 'signupContactsDone' - 'externalPolicyPaused';
    if not person.chosen then refs := refs || '{"externalPolicyPaused":true}'; end if;
    -- Already off in the way it should be.
    if item.status in ('paused', 'cancelled') and refs = item.target_refs then continue; end if;
    -- A pause they chose themselves stays theirs.
    if not person.chosen and item.status in ('paused', 'cancelled')
      and not item.target_refs ?| array['signupContactsDone', 'externalPolicyPaused'] then continue; end if;
    perform public.write_career_schedule(person.user_id, null, 'career_contact_settings_unify:v1', jsonb_build_object(
      'action', case when item.status in ('paused', 'cancelled') then 'update' else 'pause' end,
      'schedule_id', item.id, 'expected_revision', item.revision,
      'target_refs', refs,
      'actor', 'migration',
      'reason', 'Contact settings moved to the periodic run (2026-12-17): ' || person.reason));
  end loop;
  if skipped > 0 then
    raise notice 'career contact backfill: % people have no default run to pause (unfinished signup with a signup mail in flight)', skipped;
  end if;
end
$backfill$;

-- Backfill: turning off internal recommendations becomes not sharing the profile.
update public.talent_setting set profile_visibility = 'dont_share'
where get_internal_recommendation is false and profile_visibility is distinct from 'dont_share';

-- talent_setting_close_company_intro_on_privacy: 20260917162551_company_first_talent_search.sql
create trigger talent_setting_close_company_intro_on_privacy
after update of is_onboarding_done, profile_visibility, blocked_companies
on public.talent_setting
for each row execute function public.close_company_intro_on_privacy_change_v1();

alter table public.talent_setting
  drop column if exists get_external_recommendation,
  drop column if exists get_internal_recommendation,
  drop column if exists recommendation_batch_size,
  drop column if exists periodic_interval_days,
  drop column if exists external_search_default,
  drop column if exists career_email_unsubscribed_at;

-- Turning Harper's own contact off or on, as the web's setPeriodicContact does: pause or resume the default run. Their
-- choice replaces a pause Harper made (signupContactsDone, externalPolicyPaused). The Worker's email reply calls it;
-- it runs as its owner because the write touches tables the Worker's role does not write.
create or replace function public.set_career_periodic_contact(
  p_user_id uuid, p_conversation_id uuid, p_request_id text, p_on boolean, p_actor text, p_reason text,
  p_source_message_id bigint default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare item public.talent_agent_schedules; marked boolean; is_on boolean;
begin
  perform public.ensure_career_check_in(p_user_id);
  select * into item from public.talent_agent_schedules
    where talent_id = p_user_id and schedule_key = 'career_check_in' for update;
  if not found then raise exception 'No default periodic run for this person yet'; end if;
  marked := item.target_refs ?| array['signupContactsDone', 'externalPolicyPaused'];
  is_on := item.status = 'active';
  if is_on = p_on and not marked then return to_jsonb(item); end if;
  return public.write_career_schedule(p_user_id, p_conversation_id, p_request_id, jsonb_build_object(
    'action', case when is_on = p_on then 'update' when p_on then 'resume' else 'pause' end,
    'schedule_id', item.id, 'expected_revision', item.revision,
    'target_refs', item.target_refs - 'signupContactsDone' - 'externalPolicyPaused',
    'actor', coalesce(p_actor, 'user'), 'reason', p_reason)
    || case when p_source_message_id is null then '{}'::jsonb else jsonb_build_object('source_message_id', p_source_message_id) end);
end $$;
revoke all on function public.set_career_periodic_contact(uuid, uuid, text, boolean, text, text, bigint) from public, anon, authenticated;
do $$ begin
  grant execute on function public.set_career_periodic_contact(uuid, uuid, text, boolean, text, text, bigint) to service_role;
  if exists (select 1 from pg_roles where rolname = 'harper_worker') then
    grant execute on function public.set_career_periodic_contact(uuid, uuid, text, boolean, text, text, bigint) to harper_worker;
  end if;
end $$;
