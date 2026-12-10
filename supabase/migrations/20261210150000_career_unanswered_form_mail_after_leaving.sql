-- The unanswered-application-form email also reaches a candidate whose form came after they had left.
--
-- 20261127110000 emailed only forms the candidate's visible chat had displayed ("saw and left"). A form that reached
-- the chat after they closed Harper got nothing: the unseen-reply email takes only an 'invocation:' reply that worked
-- 3+ minutes after a message of theirs, and a form a background preparation saved and a later reply placed is not one.
-- 11/24~12/7: 29 unanswered application forms (24 people) arrived after the candidate had closed Harper, a median 6
-- minutes after their last message, and 2 of the 39 unanswered forms of people away from Harper got an email. A form
-- that came within 5 minutes of their last message was answered 61% of the time, one that came after an hour never.
--
-- The form now counts once a reply placed it in the chat, seen or not; every other rule stays: the candidate closed
-- every Harper page (only the page-closed record counts, never a hidden tab or a backgrounded app), at least
-- p_grace_seconds ago and at least p_grace_seconds after the form; they have written nothing since it; the
-- unseen-reply email does not take this departure; Harper is not working in the chat; a form revision is listed once
-- and a conversation gets at most one such email a day. Each listed form says whether it was shown (`shown`), so the
-- run tells a form they saw from one that came after they left.

create or replace function public.admit_career_unanswered_forms_v1(
  p_grace_seconds integer, p_window_seconds integer, p_reply_min_work_seconds integer, p_reply_window_seconds integer,
  p_limit integer default 20)
returns setof public.opportunity_discovery_run language plpgsql security invoker set search_path='' as $$
declare candidate record; run public.opportunity_discovery_run; run_id uuid;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('career_form_unanswered_scan', 0)) then return; end if;
  for candidate in
    select seen.user_id, seen.conversation_id, seen.seen_at, forms.items, forms.newest, left_at.at as left_at,
      coalesce(last_input.id, 0) as source_id
    from public.career_conversation_seen seen
    cross join lateral (
      -- id: the newest message of the candidate, the agent's input cursor; words: their newest chat message,
      -- email reply or call.
      select max(u.id) as id, max(u.id) filter (where u.message_type in ('chat', 'mail', 'call_transcript')) as words
      from public.talent_messages u
      where u.conversation_id=seen.conversation_id and u.user_id=seen.user_id and u.role='user'
    ) last_input
    left join lateral (
      select u.message_type, u.created_at from public.talent_messages u where u.id=last_input.id
    ) latest on true
    -- When the candidate left Harper: the last report of any of their pages.
    cross join lateral (
      select max(coalesce(p.closed_at, p.alive_at)) as at from public.career_page_presence p where p.user_id=seen.user_id
    ) left_at
    cross join lateral (
      select jsonb_agg(jsonb_build_object('formId', waiting.form_id, 'revision', waiting.revision,
          'messageId', waiting.id, 'createdAt', waiting.created_at, 'shown', waiting.shown, 'form', waiting.payload)
          order by waiting.id) as items,
        (array_agg(waiting.form_id::text||':'||waiting.revision::text order by waiting.id desc))[1] as newest
      from (
        select f.id, f.created_at, f.payload,
          (f.payload->>'formId')::bigint as form_id, (f.payload->>'revision')::integer as revision,
          -- Shown: the visible chat displayed a reply placing the form, after this revision was saved.
          (seen.seen_at >= f.created_at and placed.first_id <= seen.message_id) as shown
        from public.read_open_career_forms(seen.user_id, seen.conversation_id) f
        -- The first reply that places the form. A form held for a bundled review is placed by none yet. A reply
        -- placing the form comes after its first revision (formId).
        cross join lateral (
          select min(r.id) as first_id from public.talent_messages r
          where r.conversation_id=f.conversation_id and r.user_id=f.user_id and r.role='assistant'
            and r.message_type='chat' and r.id>(f.payload->>'formId')::bigint
            and r.payload->>'hidden' is distinct from 'true'
            and public.career_reply_shows_form_v1(r.content, (f.payload->>'formId')::bigint)
        ) placed
        where coalesce(f.payload->>'kind', 'form')='form'
          and (f.payload->'relatedRefs' @> '[{"type":"role"}]' or f.payload->'relatedRefs' @> '[{"type":"opportunity"}]')
          and f.created_at > now() - make_interval(secs => p_window_seconds)
          and f.created_at <= now() - make_interval(secs => p_grace_seconds)
          and f.id > coalesce(last_input.words, 0)
          -- Placed in the chat by a reply, whether or not the candidate saw it: a form that came after they left
          -- waits for them as much as one they saw and left.
          and placed.first_id is not null
          and not exists (select 1 from public.opportunity_discovery_run d
            where d.talent_id=f.user_id and d.trigger='career_form_unanswered'
              and d.trigger_payload->'unansweredForms' @> jsonb_build_array(jsonb_build_object(
                'formId', (f.payload->>'formId')::bigint, 'revision', (f.payload->>'revision')::integer)))
        order by f.id
        -- A safety bound for one email; a conversation normally has a few open application forms.
        limit 20
      ) waiting
    ) forms
    where forms.items is not null
      -- The receipt time is when the candidate last viewed this chat; the forms have waited since then.
      -- A chat last viewed over p_window_seconds ago cannot have shown a form from the window; this only
      -- keeps the scan to recently viewed conversations.
      and seen.seen_at <= now() - make_interval(secs => p_grace_seconds)
      and seen.seen_at > now() - make_interval(secs => p_window_seconds)
      -- Counted from leaving: a chat kept open for hours and closed just now waits p_grace_seconds more.
      and left_at.at <= now() - make_interval(secs => p_grace_seconds)
      -- Harper's newest reply after the candidate's latest input is one the unseen-reply email takes (the rule of
      -- admit_career_unseen_replies_v2, waiting out its grace too) and that email has not started for it yet.
      and not exists (
        select 1 from (
          select r.id, r.created_at from public.talent_messages r
          where r.conversation_id=seen.conversation_id and r.user_id=seen.user_id and r.role='assistant'
            and r.message_type='chat' and r.id>last_input.id
            and r.payload->>'careerTextReplyId' like 'invocation:%'
          order by r.id desc limit 1
        ) newest
        where newest.id>seen.message_id and seen.message_id>=last_input.id
          and latest.message_type is distinct from 'mail'
          and latest.created_at > now() - make_interval(secs => p_reply_window_seconds)
          and newest.created_at >= latest.created_at + make_interval(secs => p_reply_min_work_seconds)
          and not exists (select 1 from public.opportunity_discovery_run d
            where d.talent_id=seen.user_id and d.dedupe_key='career-reply-unseen:'||newest.id))
      -- The unseen-reply email started after the candidate left: it covers this departure while it runs and once it
      -- emailed, also after its reply window (review 11/27: otherwise the forms were emailed 3 hours later for the
      -- same departure). One that ended without an email (4 of 18 so far) leaves the forms to this one.
      and not exists (select 1 from public.opportunity_discovery_run d
        where d.talent_id=seen.user_id and d.conversation_id=seen.conversation_id and d.trigger='career_reply_unseen'
          and d.created_at >= left_at.at
          and (d.status in ('queued', 'running', 'handed_off')
            or exists (select 1 from public.talent_opportunity_delivery e
              where e.discovery_run_id=d.id and e.status in ('queued', 'retry', 'sending', 'sent'))))
      -- Harper is still working in this chat (a turn not completed, other than a cleanup): its reply may be one the
      -- unseen-reply email takes, so the forms wait (review 11/27: an answered form starts a turn, and the other forms
      -- were emailed while it ran). A turn on hold (activity.waitingForReply) waits only for a newer request of the
      -- candidate's to be handled first and then resumes by itself, never for their answer, so it holds them too.
      and not exists (select 1 from public.talent_external_operations i
        where i.user_id=seen.user_id and i.conversation_id=seen.conversation_id and i.kind='career_invocation'
          and i.status<>'completed'
          and coalesce(i.request->>'cleanup', 'false')<>'true' and not i.request ? 'cleanup_browser_session')
      and public.career_pages_closed_v1(seen.user_id, seen.seen_at)
      and not public.is_talent_test_account(seen.user_id)
      and not exists (select 1 from public.talent_users t where t.user_id=seen.user_id and t.deleted_at is not null)
      -- At most one such email a day per conversation, whatever happened to the earlier run.
      and not exists (select 1 from public.opportunity_discovery_run d
        where d.talent_id=seen.user_id and d.conversation_id=seen.conversation_id
          and d.trigger='career_form_unanswered' and d.created_at > now() - interval '1 day')
    order by seen.seen_at
    limit p_limit
  loop
    run_id := gen_random_uuid();
    insert into public.opportunity_discovery_run(id, talent_id, conversation_id, trigger, run_mode, status, dedupe_key,
      target_recommendation_count, trigger_payload)
    values (run_id, candidate.user_id, candidate.conversation_id, 'career_form_unanswered', 'immediate', 'handed_off',
      'career-form-unanswered:'||candidate.newest, 0,
      jsonb_build_object('runContract', 'career_agent_v1',
        -- A notice about waiting forms is not a discovery run; keep the periodic cadence unchanged.
        'cadencePolicy', jsonb_build_object('affectsBaseCadence', false),
        'unansweredForms', candidate.items, 'chatSeenAt', candidate.seen_at, 'leftAt', candidate.left_at,
        'agentInvocation', jsonb_build_object('replyId', 'background:'||run_id,
          'sourceMessageCursor', candidate.source_id, 'acceptedAt', now())))
    returning * into run;
    return next run;
  end loop;
end $$;

revoke all on function public.admit_career_unanswered_forms_v1(integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.admit_career_unanswered_forms_v1(integer, integer, integer, integer, integer) to service_role;
