-- The internal hiring channel (C0AKK93FMH8) did not show candidates who asked to be connected through
-- Harper-to-Harper correspondence. Since 11/17 these requests are written as talent_progress
-- kind='intro_to_company' with metadata.deliveryOwner='agent_contact_v1' (src/lib/agentContacts/companyTools.ts),
-- and the trigger only knew candidate_role_recommendation_accepted, which that path no longer writes
-- (11/17-11/26: 106 requests, 0 notices). Same function as 20261117100000_share_link_free_intro.sql step 5
-- with one branch added. The web label for the new action ships in internalHiringNotificationText.ts;
-- a notice recorded before that build is retried every 5 minutes until it can be posted.
begin;

create or replace function public.capture_internal_hiring_notification()
returns trigger language plpgsql security definer set search_path='' as $$
declare action text; actor_label text; organizer_label text; details jsonb:='{}'; previous jsonb:='{}';
begin
  if tg_op='UPDATE' then previous:=to_jsonb(old); end if;
  if tg_table_name='talent_progress' then
    if new.kind='org_stage_change' and new.metadata->>'stage' is distinct from new.metadata->>'previousStage' then
      if new.metadata->>'stage'='process_stopped' then
        action:=case when new.metadata->>'previousStage'='pending_connection' then 'company_connection_declined' else 'company_process_ended' end;
      elsif new.metadata->>'previousStage'='pending_connection' and new.metadata->>'stage' not in ('archived','pending_connection') then
        action:='company_connection_accepted';
        -- The accepted company-first Intro is connected automatically, under the
        -- original requester's account. Do not mislabel that as another human decision.
        if exists(select 1 from public.company_intro_candidates i where i.recommendation_id=new.recommendation_id
          and i.talent_decision_at is not null and i.status in ('connecting','connected')) then
          action:='intro_connected'; actor_label:='Harper 시스템';
        end if;
      end if;
      details:=jsonb_build_object('notifyCandidate',new.metadata->'notifyCandidateOnClosure','channel',new.metadata->>'decisionChannel');
    elsif new.kind='candidate_role_recommendation_accepted' then
      action:='candidate_recommendation_accepted';
      select coalesce(nullif(name,''),email)||'(후보자)' into actor_label from public.talent_users where user_id=new.talent_id;
    -- Added 20261126160000: the candidate's Harper introduced them and the company's Harper presented
    -- them, which puts the Role in pending_connection. The older role-matching outbox also writes
    -- candidate_role_recommendation_accepted for the same request, so only the agent path is added.
    elsif new.kind='intro_to_company' and new.metadata->>'deliveryOwner'='agent_contact_v1' then
      action:='candidate_connection_requested';
      select coalesce(nullif(name,''),email)||'(후보자)' into actor_label from public.talent_users where user_id=new.talent_id;
    end if;
    if action is not null then
      perform public.record_internal_hiring_notification('progress:'||new.id,new.role_id,new.talent_id,action,
        new.company_user_id,actor_label,details,new.created_at);
    end if;
  elsif tg_table_name='company_decision_events' then
    if new.action='pass' and new.subject_kind='member_candidate' and new.intro_candidate_id is not null then
      perform public.record_internal_hiring_notification('company-pass:'||new.id,new.role_id,new.subject_id,
        'company_intro_passed',new.actor_user_id,null,jsonb_build_object('channel',new.channel),new.created_at);
    end if;
  elsif tg_table_name='company_intro_candidates' then
    if new.requested_at is not null and previous->>'requested_at' is distinct from to_jsonb(new)->>'requested_at' then
      perform public.record_internal_hiring_notification('intro-request:'||new.id||':'||new.requested_at,new.role_id,new.talent_id,
        'intro_requested',new.requested_by_company_user_id,null,'{}',new.requested_at);
    end if;
    if new.candidate_sent_at is not null and previous->>'candidate_sent_at' is distinct from to_jsonb(new)->>'candidate_sent_at' then
      perform public.record_internal_hiring_notification('intro-sent:'||new.id||':'||new.candidate_sent_at,new.role_id,new.talent_id,
        'intro_sent',null,'Harper 시스템','{}',new.candidate_sent_at);
    end if;
    if new.talent_decision_at is not null and previous->>'talent_decision_at' is distinct from to_jsonb(new)->>'talent_decision_at' then
      action:=case when new.close_reason='talent_declined' then 'candidate_intro_declined'
        when new.status in ('connecting','connected') then 'candidate_intro_accepted' end;
      if action is not null then
        select coalesce(nullif(name,''),email)||'(후보자)' into actor_label from public.talent_users where user_id=new.talent_id;
        -- 후보자 링크 (#1, added 20261117100000): accepted from the link consent, not by the candidate just now.
        if action='candidate_intro_accepted' and current_setting('harper.feedback_source',true)='candidate_link_consent' then
          actor_label:='Harper 시스템(후보자 링크 동의)';
        end if;
        perform public.record_internal_hiring_notification('intro-decision:'||new.id||':'||new.talent_decision_at,new.role_id,new.talent_id,
          action,null,actor_label,'{}',new.talent_decision_at);
      end if;
    end if;
  elsif tg_table_name='career_email_messages' then
    if new.direction='outbound' and new.status='sent' and previous->>'status' is distinct from 'sent'
      and (new.mail_type='org_intro' or new.metadata->>'emailKind'='orgIntro')
      and nullif(new.metadata->>'resendEmailId','') is not null then
      perform public.record_internal_hiring_notification('connection-email:'||new.id,(new.metadata->>'roleId')::uuid,new.talent_id,
        'connection_email_sent',null,'Harper 시스템',jsonb_build_object('requester',new.metadata->>'companyUserName'),new.occurred_at);
    end if;
  elsif tg_table_name='meeting_schedules' then
    if new.status='confirmed' and previous->>'status' is distinct from 'confirmed' then action:='meeting_confirmed';
    elsif new.status='confirmed' and (previous->>'confirmed_start_at' is distinct from to_jsonb(new)->>'confirmed_start_at'
      or previous->>'confirmed_end_at' is distinct from to_jsonb(new)->>'confirmed_end_at') then action:='meeting_rescheduled';
    elsif new.status='cancelled' and previous->>'status'='confirmed' then action:='meeting_cancelled'; end if;
    if action is not null then
      -- Organizer is a separate fact, never assumed to be the person who changed it.
      select coalesce(nullif(name,''),email) into organizer_label from public.company_users where user_id=new.organizer_company_user_id;
      if previous#>>'{source_refs,calendarMutation,operationKey}' is distinct from new.source_refs#>>'{calendarMutation,operationKey}' then
        actor_label:=new.source_refs#>>'{calendarMutation,actorLabel}';
      elsif action='meeting_confirmed' and previous->>'status'='awaiting_talent' and exists(
        select 1 from public.meeting_schedule_rounds r where r.id=new.active_round_id and r.status='confirmed'
          and r.submitted_at=new.updated_at and jsonb_array_length(coalesce(r.candidate_options,'[]'))>0
      ) then
        select coalesce(nullif(name,''),email)||'(후보자·예약 링크 제출)' into actor_label from public.talent_users where user_id=new.talent_id;
      end if;
      perform public.record_internal_hiring_notification('meeting:'||new.id||':'||new.version||':'||action,new.role_id,new.talent_id,
        action,null,coalesce(actor_label,'Harper 시스템(일정 기록·변경자 미기록)'),
        jsonb_build_object('startsAt',new.confirmed_start_at,'endsAt',new.confirmed_end_at,'timezone',new.timezone,
          'previousStartsAt',previous->>'confirmed_start_at','previousEndsAt',previous->>'confirmed_end_at','organizer',organizer_label),new.updated_at);
    end if;
  end if;
  return new;
end $$;
revoke all on function public.capture_internal_hiring_notification() from public,anon,authenticated;

notify pgrst, 'reload schema';
commit;
