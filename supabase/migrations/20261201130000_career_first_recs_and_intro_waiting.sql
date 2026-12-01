-- First recommendations, the day-after follow-up, resuming the signup form, and news while an introduction waits
-- (Shaun 12/01; docs/career-good-opportunity-recommendation-ko.md 3절, docs/career-agent-harness-ko.md 10절).
--
-- 1. talent_setting.onboarding_progress: where the person is in the signup form ({step, engagementTypes,
--    profileVisibility}). The form saves it as they move on, so it opens there again and Harper's mail to someone who
--    left it says where they stopped. Their settings themselves still change only when they submit the form. Read only
--    while the signup is unfinished; it stays after that.
--
-- 2. ensure_career_check_in: finishing the signup moves the first run of Harper's default periodic run to a day
--    later (it was the cadence, three days). That first run is the follow-up to Harper's first message for someone
--    who has not answered it; code skips it for someone who answered (src/lib/career/background/runStart.ts), and the
--    later runs keep the cadence. Under the legacy runtime switch (CAREER_AGENT_RUNTIME=legacy) nothing skips it.
--
-- 3. company_profile_viewed: a candidate-visible progress row, written by the app when someone at the company opens
--    the profile of a person whose introduction reached it and still waits on its decision. One per role; it says
--    only that the company opened the profile, never who or how often. The audience trigger keeps unknown kinds
--    private, so the kind is added there.
--
-- 4. introduction_waiting: a daily source for an introduction the person accepted that reached the company and has
--    had no company decision by the 3rd and the 7th day after (Korean calendar days). Code decides when; Harper
--    decides the words. The source is open from the start of that day, so the day's first run for the person takes it
--    in: a default run due that day merges with it, and the daily batch runs once a day per person after 09:00 KST.
--    A waiting update therefore never makes a second contact the same day.
--
-- Every function below is replaced whole from its live definition (checked 2026-12-01), changing only what is
-- described here. Code reads the old state as well, so applying this file is not a deploy precondition: before it,
-- the form simply starts at the first step, the first periodic run comes after three days, no profile-view row is
-- recorded, and no waiting source is recorded.
begin;

alter table public.talent_setting add column if not exists onboarding_progress jsonb;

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
       target_refs=(target_refs-'externalRecommendations'-'externalPolicyPaused')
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

create or replace function public.set_talent_progress_audiences_v1()
returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $$
declare
  v_original_text text := new.text;
begin
  new.metadata := coalesce(new.metadata, '{}'::jsonb);

  if new.kind in ('candidate_contact_preferences_changed', 'company_intro_decision') then
    new.open_to_talent := true;
    new.open_to_company := true;
  elsif new.kind in ('memo', 'saved_stage_changed') then
    new.open_to_talent := true;
    new.open_to_company := false;
  elsif new.kind = 'candidate_requested_connection' then
    new.open_to_talent := true;
    new.open_to_company := false;
    new.text := '이 역할의 우선 검토를 요청했습니다.';
  elsif new.kind = 'internal_fit_question_asked' then
    new.open_to_talent := true;
    new.open_to_company := false;
    new.text := 'Harper가 이 역할의 적합성을 확인하는 질문을 보냈습니다.';
  elsif new.kind = 'internal_followup_sent' then
    new.open_to_talent := true;
    new.open_to_company := true;
    new.text := 'Harper가 이 역할의 진행 확인 연락을 보냈습니다.';
  elsif new.kind = 'internal_process_stopped_notified' then
    new.open_to_talent := true;
    new.open_to_company := true;
    new.text := case new.metadata ->> 'closureKind'
      when 'role_ended' then 'Harper가 이 역할의 채용 종료를 안내했습니다.'
      when 'company_process_stopped' then 'Harper가 회사의 결정으로 이 역할의 프로세스 종료를 안내했습니다.'
      else 'Harper가 이 역할의 프로세스 종료를 안내했습니다.' end;
  elsif new.kind = 'company_request_followup_sent' then
    new.open_to_talent := true;
    new.open_to_company := true;
    new.text := 'Harper가 이 역할에 관한 회사의 요청을 다시 안내했습니다.';
  elsif new.kind = 'candidate_role_recommendation_presented' then
    new.open_to_talent := true;
    new.open_to_company := false;
    new.text := 'Harper가 이 역할을 제안했습니다.';
  elsif new.kind = 'candidate_role_recommendation_accepted' then
    new.open_to_talent := true;
    new.open_to_company := false;
    new.text := '이 역할의 제안을 수락했습니다.';
  elsif new.kind = 'company_profile_viewed' then
    -- The candidate sees that the company opened their profile; never who opened it or how often.
    new.open_to_talent := true;
    new.open_to_company := false;
    new.text := '회사가 프로필을 열어봤어요.';
  elsif new.kind = 'org_candidate_activity' then
    new.open_to_talent := coalesce(new.metadata ->> 'eventType' in
      ('candidate_contact_sent', 'candidate_message_delivered',
       'candidate_response_received'), false);
    new.open_to_company := new.open_to_talent;
    -- The same delivered message is available to both parties.
  elsif new.kind = 'org_stage_change' then
    -- A candidate's actual process stop is shared with both parties, unlike
    -- their private Career saved-stage changes.
    new.open_to_talent := coalesce(
      new.metadata ->> 'stage' = 'process_stopped'
        and new.metadata ->> 'stopReason' = 'candidate',
      false
    );
    new.open_to_company := true;
    new.text := case
      when new.metadata ->> 'stage' = 'process_stopped'
        and new.metadata ->> 'stopReason' = 'candidate'
        then '후보자가 진행 중단을 요청하여 이 포지션의 프로세스가 종료되었습니다.'
      when new.metadata ->> 'stage' = 'connected'
        or nullif(btrim(new.metadata ->> 'acceptReason'), '') is not null
        then '회사에서 이 역할의 진행을 수락했습니다.'
          || case when nullif(btrim(new.metadata ->> 'acceptReason'), '') is not null
            then E'\n이유: ' || btrim(new.metadata ->> 'acceptReason') else '' end
      when new.metadata ->> 'stage' = 'process_stopped'
        or nullif(btrim(new.metadata ->> 'stopNote'), '') is not null
        then '회사에서 이 역할의 채용 프로세스를 중단했습니다.'
          || case when nullif(btrim(new.metadata ->> 'stopNote'), '') is not null
            then E'\n이유: ' || btrim(new.metadata ->> 'stopNote') else '' end
      else new.text end;
  elsif new.kind in ('org_note', 'org_candidate_role_move') then
    new.open_to_talent := false;
    new.open_to_company := true;
  elsif new.kind = 'org_slack_profile_view' then
    new.open_to_talent := false;
    new.open_to_company := true;
    new.text := '후보자 프로필을 열람했습니다.';
  elsif new.kind = 'intro_to_company' then
    new.open_to_talent := false;
    new.open_to_company := coalesce(new.metadata ->> 'deliveryStatus' = 'sent', false);
    if new.open_to_company then
      new.text := 'Harper가 후보자 정보를 회사에 전달했습니다.';
    end if;
  else
    new.open_to_talent := false;
    new.open_to_company := false;
  end if;

  if new.text is distinct from v_original_text
      and not (new.metadata ? '_internal_original_text') then
    new.metadata := new.metadata || jsonb_build_object(
      '_internal_original_text', v_original_text
    );
  end if;
  return new;
end;
$$;

-- An introduction the person accepted that reached the company and still waits for the company's first decision:
-- the process is theirs and current, the Role is open, and no company stage change came after it reached the
-- company. A company agent's acknowledgement is not a decision. Stopped contact ends the waiting updates.
create or replace function public.career_introduction_waiting_v1(p_rec uuid,p_talent uuid,p_now timestamptz default now())
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('roleId',s.role_id,'sentAt',s.sent_at)
 from (select p.role_id,min(p.created_at) sent_at from public.talent_progress p
   where p.talent_id=p_talent and p.recommendation_id=p_rec and p.kind='intro_to_company' group by p.role_id) s
 join public.company_roles r on r.role_id=s.role_id
 left join public.talent_setting t on t.user_id=p_talent
 where public.career_closure_recommendation_current(p_rec,p_talent)
   and r.source_type='internal' and lower(btrim(coalesce(r.status,''))) in ('active','top_priority','paused')
   and not coalesce(r.is_expired,false) and (r.expires_at is null or r.expires_at>p_now)
   and lower(btrim(coalesce(r.information->>'testOnly','false'))) not in ('true','1','yes','on')
   and t.status is distinct from 'stopped'
   and not exists(select 1 from public.talent_progress o where o.talent_id=p_talent and o.role_id=s.role_id
     and o.kind='org_stage_change' and o.created_at>s.sent_at)
 order by s.sent_at limit 1
$$;
revoke all on function public.career_introduction_waiting_v1(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.career_introduction_waiting_v1(uuid,uuid,timestamptz) to service_role;

create or replace function public.collect_career_daily_sources(p_now timestamptz default now())
returns void language plpgsql security invoker set search_path='' as $$
declare f record; m record; w record; milestone integer; waited integer;
  today date:=(p_now at time zone 'Asia/Seoul')::date;
  day_end timestamptz:=(today+1)::timestamp at time zone 'Asia/Seoul';
  tomorrow_end timestamptz:=(today+2)::timestamp at time zone 'Asia/Seoul';
begin
 for f in select * from public.company_talent_followups where status='pending' and due_at<day_end and delivery_run_id is null
   and not exists(select 1 from public.career_daily_sources s where s.talent_id=company_talent_followups.talent_id
     and s.source_kind='company_followup' and s.source_id=company_talent_followups.id::text and s.source_revision=company_talent_followups.revision::text)
   and not exists(select 1 from public.opportunity_discovery_run r where r.talent_id=company_talent_followups.talent_id
     and r.status in ('queued','running','handed_off','completed') and r.trigger_payload->'sourceEvents' @>
       jsonb_build_array(jsonb_build_object('sourceKind','company_followup','sourceId',company_talent_followups.id,'revision',company_talent_followups.revision)))
 loop
   perform public.record_career_daily_source(f.talent_id,'company_followup',f.id::text,f.revision::text,f.due_at,'{}');
 end loop;
 for m in select * from public.meeting_schedules where status='confirmed'
   and ((confirmed_start_at>p_now and confirmed_start_at<tomorrow_end)
     or (confirmed_start_at is null and source_refs->>'calendarDate' in (today::text,(today+1)::text)))
 loop
   perform public.record_career_daily_source(m.talent_id,'appointment',m.id::text,m.version::text,
     today::timestamp at time zone 'Asia/Seoul',
     jsonb_build_object('targetRefs',jsonb_build_object('meetingScheduleIds',jsonb_build_array(m.id)),
       'startsAt',m.confirmed_start_at,'calendarDate',m.source_refs->>'calendarDate',
       'summary','An appointment of theirs is today or tomorrow.'));
 end loop;
 -- An introduction still waiting on the 3rd and the 7th Korean calendar day after it reached the company; only the
 -- latest point is recorded, so one first seen after the 7th day is told once. The source opens at the start of that
 -- day, so the day's first run for the person takes it in with anything else due that day.
 for w in select p.talent_id,p.recommendation_id,p.role_id,min(p.created_at) sent_at
   from public.talent_progress p
   where p.kind='intro_to_company' and p.recommendation_id is not null and p.created_at>p_now-interval '16 days'
   group by p.talent_id,p.recommendation_id,p.role_id
 loop
   waited:=today-(w.sent_at at time zone 'Asia/Seoul')::date;
   if waited<3 or waited>=15 then continue; end if;
   if public.career_introduction_waiting_v1(w.recommendation_id,w.talent_id,p_now) is null then continue; end if;
   milestone:=case when waited>=7 then 7 else 3 end;
   perform public.record_career_daily_source(w.talent_id,'introduction_waiting',w.recommendation_id::text,milestone::text,
     ((w.sent_at at time zone 'Asia/Seoul')::date+milestone)::timestamp at time zone 'Asia/Seoul',
     jsonb_build_object('roleIds',jsonb_build_array(w.role_id),'recommendationId',w.recommendation_id,
       -- The days actually waited when recorded: a catch-up (the first day after this migration, a missed day) says so.
       'sentAt',w.sent_at,'waitingDays',waited,
       'summary','An introduction they accepted reached the company and has had no company decision since.'));
 end loop;
 update public.career_daily_sources s set cancelled_at=p_now
   where finished_at is null and cancelled_at is null
     and not public.career_daily_source_current(s.id,s.talent_id,p_now);
end $$;

create or replace function public.career_daily_source_current(p_id uuid,p_talent uuid,p_now timestamptz default now(),p_run_id uuid default null)
returns boolean language plpgsql stable security invoker set search_path='' as $$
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
       and t.get_internal_recommendation is distinct from false and t.profile_visibility is distinct from 'dont_share'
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
end $$;

commit;
