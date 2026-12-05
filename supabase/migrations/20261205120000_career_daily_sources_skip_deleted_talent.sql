-- harper_incidents #162: a company follow-up whose talent no longer exists (account deleted) made
-- record_career_daily_source fail on career_daily_sources_talent_id_fkey, which failed the whole collector and
-- stopped every periodic Career run from 12/5 00:00 KST. company_talent_followups has no talent foreign key, so the
-- collector only takes follow-ups for a talent that is still there (as the earlier Worker collector did).
create or replace function public.collect_career_daily_sources(p_now timestamptz default now())
returns void language plpgsql security invoker set search_path='' as $$
declare f record; m record; w record; milestone integer; waited integer;
  today date:=(p_now at time zone 'Asia/Seoul')::date;
  day_end timestamptz:=(today+1)::timestamp at time zone 'Asia/Seoul';
  tomorrow_end timestamptz:=(today+2)::timestamp at time zone 'Asia/Seoul';
begin
 for f in select * from public.company_talent_followups where status='pending' and due_at<day_end and delivery_run_id is null
   and exists(select 1 from public.talent_users u where u.user_id=company_talent_followups.talent_id and u.deleted_at is null)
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
