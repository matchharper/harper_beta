-- Appointments reach Harper the day before, and stay current while Harper updates them.
--
-- Seen in the Harper redesign review (docs/evaluation/harper-redesign-comparison, 2026-11-25): the daily scan
-- recorded only appointments starting today. The daily batch runs after 09:00 KST, so for a morning interview the
-- person heard from Harper, at best, shortly before it, and preparation the day before happened only when a
-- periodic run fell on that day. The scan now records appointments starting before the end of tomorrow (KST), with
-- date-only appointments for today or tomorrow. A source is recorded once per appointment version, so an
-- appointment recorded the day before is not recorded again on the day.
--
-- The same review found that a run which recorded what it learned about the appointment (appointments.md, a new
-- version) made its own source stale, so its message was refused ("Career source changed or was cancelled.").
-- A later version is the same appointment updated; it stays current while it is confirmed and ahead.
--
-- The source's summary states the fact instead of telling Harper what to do (implementation plan B4).

create or replace function public.collect_career_daily_sources(p_now timestamptz default now())
returns void language plpgsql security invoker set search_path='' as $$
declare f record; m record;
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
 end if;
 return false;
end $$;

revoke all on function public.collect_career_daily_sources(timestamptz),
  public.career_daily_source_current(uuid,uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.collect_career_daily_sources(timestamptz),
  public.career_daily_source_current(uuid,uuid,timestamptz,uuid) to service_role;
