-- A person's own request for an internal Role may coexist with the company's undecided "ready" card.
-- The guard exists so Harper does not push a candidate-first recommendation over a company-first route.
-- A request the person made is not that push, and blocking it left both sides waiting on each other
-- (ready never expires on its own). When the person later accepts the introduction, the existing
-- handoff_ready_company_candidate_on_acceptance_v1 trigger closes the ready card and moves the pair to
-- pending connection, the same as accepting an earlier Harper recommendation.
begin;

create or replace function public.guard_candidate_first_against_company_intro_v1()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_workspace_id uuid;
begin
  select role.company_workspace_id
  into v_workspace_id
  from public.company_roles role
  where role.role_id = new.role_id
    and lower(btrim(coalesce(role.source_type, ''))) = 'internal';

  if v_workspace_id is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(
      'company_talent_route:' || v_workspace_id::text || ':' || new.talent_id::text,
      0
    )
  );

  if exists(select 1 from public.opportunity_discovery_run delivery where delivery.id=new.discovery_run_id
      and delivery.trigger_payload->'manualInternalRecommendation'->>'type'='scheduled_matching_candidate_first'
      and delivery.trigger_payload->'manualInternalRecommendation'->>'matchingReviewId' is not null)
    and not public.scheduled_candidate_delivery_is_current_v1(new.talent_id,new.role_id,new.discovery_run_id)
    then raise exception 'scheduled_matching_selection_changed' using errcode='23505'; end if;

  if exists (
    select 1
    from public.company_intro_candidates intro
    where intro.company_workspace_id = v_workspace_id
      and intro.role_id = new.role_id
      and intro.talent_id = new.talent_id
      and (intro.status='connecting' or (intro.status='ready'
        and coalesce(current_setting('harper.recommendation_source', true), '') <> 'candidate_request'
        and not (public.scheduled_candidate_delivery_is_current_v1(new.talent_id,new.role_id,new.discovery_run_id) or exists (
        select 1 from public.talent_opportunity_matching_review selected
        join public.talent_opportunity_fit fit on fit.talent_id=selected.talent_id and fit.opportunity_id=selected.opportunity_id
        where selected.talent_id=new.talent_id and selected.opportunity_id=new.role_id
          and selected.decision in ('candidate_first','both') and selected.closed_at is null
          and selected.input_fingerprint=fit.input_fingerprint and fit.expires_at>now()
      ))))
  ) then
    raise exception using
      errcode = '23505',
      message = 'active company-first route already exists for this Role and Talent';
  end if;

  if exists (
    select 1
    from public.company_intro_candidates intro
    where intro.company_workspace_id = v_workspace_id
      and intro.role_id = new.role_id
      and intro.talent_id = new.talent_id
      and intro.status = 'awaiting_talent'
      and not (
        intro.role_id = new.role_id
        and intro.recommendation_id is null
        and intro.requested_at is not null
        and cardinality(intro.intro_recipient_emails) > 0
        and new.opportunity_type = 'intro_request'
        and new.discovery_run_id = intro.delivery_run_id
      )
  ) then
    raise exception using
      errcode = '23505',
      message = 'another company-first route already exists for this Role and Talent';
  end if;

  return new;
end;
$function$;

create or replace function public.ensure_requested_internal_role_v1(p_talent uuid, p_role uuid, p_operation text, p_source jsonb)
returns jsonb
language plpgsql
set search_path to ''
as $function$
declare rec public.talent_opportunity_recommendation; created boolean:=false; role_info jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('talent-role-recommendation-change:'||p_talent,0));
 role_info:=public.read_career_internal_role_v1(p_talent,p_role);
 if not exists(select 1 from public.talent_conversations c where c.user_id=p_talent and c.id=(p_source->>'conversationId')::uuid) then raise exception 'conversation_unavailable'; end if;
 if p_source->>'userMessageId' is not null and not exists(select 1 from public.talent_messages m where m.id=(p_source->>'userMessageId')::bigint
   and m.user_id=p_talent and m.conversation_id=(p_source->>'conversationId')::uuid and m.role='user') then raise exception 'source_message_unavailable'; end if;
 if p_source->>'userMessageId' is null and not exists(select 1 from public.opportunity_discovery_run run where run.id=(p_source->>'backgroundRunId')::uuid
   and run.talent_id=p_talent and run.trigger_payload->>'runContract'='career_agent_v1' and run.status='handed_off')
   and not exists(select 1 from public.talent_external_operations e where e.id=(p_source->>'voiceEventId')::uuid and e.user_id=p_talent and e.conversation_id=(p_source->>'conversationId')::uuid
     and e.kind='voice_tool_request' and e.request->>'toolName'='apply_to_internal_role' and e.request#>>'{arguments,roleId}'=p_role::text)
   then raise exception 'request_source_required'; end if;
 select * into rec from public.talent_opportunity_recommendation where talent_id=p_talent and role_id=p_role order by created_at desc,id desc limit 1 for update;
 if not found then
   -- Read by guard_candidate_first_against_company_intro_v1 for this insert only.
   perform set_config('harper.recommendation_source','candidate_request',true);
   insert into public.talent_opportunity_recommendation(talent_id,role_id,opportunity_type,kind,evidence,fit_reasons,preference_fit,tradeoffs)
   values(p_talent,p_role,'internal_recommendation','match',jsonb_build_array(jsonb_build_object('source','candidate_request','operationId',p_operation,'request',p_source)),'[]','{}','[]') returning * into rec;
   perform set_config('harper.recommendation_source','',true);
   created:=true;
   insert into public.talent_opportunity_tag(talent_id,opportunity_id,tag) values(p_talent,p_role,'내부:추천') on conflict do nothing;
 end if;
 -- Older writers have a membership trigger; ON CONFLICT also handles those.
 insert into public.talent_opportunity_memberships(talent_id,recommendation_id,role_id,explanation,rank,archived_at)
 values(p_talent,rec.id,p_role,'',coalesce(rec.rank,0),case when rec.feedback='dislike' or rec.saved_stage='hidden' then now() else null end) on conflict do nothing;
 return jsonb_build_object('recommendationId',rec.id,'created',created,'role',role_info,'feedback',rec.feedback,'savedStage',rec.saved_stage,'introductionRootId',to_jsonb(rec)->>'agent_introduction_root_id',
   'visible',exists(select 1 from public.talent_opportunity_memberships where recommendation_id=rec.id and talent_id=p_talent and archived_at is null));
end $function$;

commit;
