-- Default introductions share only the current public primary resume.
-- Explicit role assignments keep their selected immutable document versions.


create or replace function public.pin_agent_contact_material_v1(p_talent uuid,p_role uuid,p_operation text,p_selection jsonb,p_source jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare prepared public.talent_role_materials; last_revision bigint; result jsonb; profile jsonb; docs jsonb; expected_docs jsonb; saved uuid;
begin
 p_selection:=nullif(p_selection,'null'::jsonb);
 perform pg_advisory_xact_lock(hashtextextended('talent-material:'||p_talent||':'||p_role,0));
 select id into saved from public.talent_role_materials where talent_id=p_talent and role_id=p_role and operation_id=p_operation;
 if found then return saved; end if;
 select coalesce(max(revision),0) into last_revision from public.talent_role_materials where talent_id=p_talent and role_id=p_role;
 select * into prepared from public.talent_role_materials where talent_id=p_talent and role_id=p_role
   and coalesce(source->'defaultAcceptance','false')<>'true'::jsonb and coalesce(source->'agentSnapshot','false')<>'true'::jsonb order by revision desc limit 1;
 if p_selection is not null and (p_selection->>'assignmentRevision')::bigint is distinct from last_revision then raise exception 'role_assignment_revision_conflict'; end if;
 if prepared.action='set' then
   if p_selection is not null and (p_selection->>'materialId')::uuid is distinct from prepared.id then raise exception 'role_assignment_revision_conflict'; end if;
   if exists(select 1 from jsonb_array_elements(prepared.documents) d where coalesce(d->>'origin_type','')<>'legacy_upload'
     and not exists(select 1 from public.talent_documents doc where doc.id=(d->>'id')::uuid and doc.talent_id=p_talent and not doc.is_deleted)) then raise exception 'shared_document_unavailable'; end if;
   return prepared.id;
 end if;
 if p_selection->>'materialId' is not null then raise exception 'role_assignment_revision_conflict'; end if;
 profile:=public.read_talent_profile_v1(p_talent,null,null);
 select coalesce(jsonb_agg(jsonb_build_object('documentId',id,'revision',coalesce(revision,1)) order by id),'[]') into docs
   from public.talent_documents where talent_id=p_talent and kind='resume' and is_primary and is_public and not is_deleted;
 if p_selection is not null then
   if (p_selection->>'profileId') is distinct from (profile->>'profileId') or (p_selection->>'profileRevision')::bigint is distinct from (profile->>'revision')::bigint then raise exception 'default_profile_revision_conflict'; end if;
   select coalesce(jsonb_agg(value order by value->>'documentId'),'[]') into expected_docs from jsonb_array_elements(coalesce(p_selection->'documents','[]'));
   if expected_docs is distinct from docs then raise exception 'default_documents_revision_conflict'; end if;
 end if;
 result:=public.assign_talent_role_materials_v1(p_talent,p_role,'set',last_revision,(profile->>'profileId')::uuid,(profile->>'revision')::bigint,docs,p_operation,
   p_source||jsonb_build_object('defaultAcceptance',true,'agentSnapshot',true));
 return (result->>'id')::uuid;
end $$;

create or replace function public.pin_talent_role_material_v1(p_talent_id uuid,p_recommendation_id uuid,p_material_id uuid default null,p_expected_revision bigint default null,p_source jsonb default '{}') returns uuid
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_rec public.talent_opportunity_recommendation; v_current public.talent_role_materials; v_saved jsonb; v_id uuid;
begin
 select * into v_rec from public.talent_opportunity_recommendation where id=p_recommendation_id and talent_id=p_talent_id for update;
 if not found then raise exception 'internal_opportunity_not_found'; end if;
 if v_rec.shared_material_id is not null then return v_rec.shared_material_id; end if;
 perform pg_advisory_xact_lock(hashtextextended('talent-material:'||p_talent_id||':'||v_rec.role_id,0));
 select * into v_current from public.talent_role_materials where talent_id=p_talent_id and role_id=v_rec.role_id order by revision desc limit 1;
 if p_material_id is not null and (v_current.id is distinct from p_material_id or v_current.revision is distinct from p_expected_revision or v_current.action<>'set') then raise exception 'role_assignment_revision_conflict'; end if;
 if p_material_id is null and p_expected_revision is not null and coalesce(v_current.revision,0)<>p_expected_revision then raise exception 'role_assignment_revision_conflict'; end if;
 if v_current.id is null or v_current.action='clear' then
  v_saved:=public.assign_talent_role_materials_v1(p_talent_id,v_rec.role_id,'set',coalesce(v_current.revision,0),null,null,
    coalesce((select jsonb_agg(jsonb_build_object('documentId',id,'revision',coalesce(revision,1))) from public.talent_documents where talent_id=p_talent_id and kind='resume' and is_primary and is_public and not is_deleted),'[]'),
    'acceptance:'||p_recommendation_id,p_source||jsonb_build_object('defaultAcceptance',true));
  v_id:=(v_saved->>'id')::uuid;
 else v_id:=v_current.id; end if;
 update public.talent_opportunity_recommendation set shared_material_id=v_id where id=p_recommendation_id;
 update public.company_intro_candidates set shared_material_id=v_id where recommendation_id=p_recommendation_id and talent_id=p_talent_id and role_id=v_rec.role_id;
 return v_id;
end $$;

create or replace function public.assign_talent_role_materials_v1(p_talent_id uuid,p_role_id uuid,p_action text,p_expected_revision bigint,p_profile_id uuid,p_profile_revision bigint,p_documents jsonb,p_operation_id text,p_source jsonb default '{}') returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_current public.talent_role_materials; v_saved public.talent_role_materials; v_profile jsonb; v_doc jsonb; v_document public.talent_documents; v_documents jsonb:='[]';
begin
 perform pg_advisory_xact_lock(hashtextextended('talent-material:'||p_talent_id||':'||p_role_id,0));
 if not exists(select 1 from public.talent_users where user_id=p_talent_id and deleted_at is null) then raise exception 'profile_owner_not_found'; end if;
 select * into v_saved from public.talent_role_materials where talent_id=p_talent_id and operation_id=p_operation_id;
 if found then return to_jsonb(v_saved); end if;
 perform 1 from public.company_roles where role_id=p_role_id and source_type='internal';
 if not found then raise exception 'internal_role_not_found'; end if;
 select * into v_current from public.talent_role_materials where talent_id=p_talent_id and role_id=p_role_id order by revision desc limit 1;
 if coalesce(p_expected_revision,0)<>coalesce(v_current.revision,0) then raise exception 'role_assignment_revision_conflict'; end if;
 if p_action='set' then
  v_profile:=public.read_talent_profile_v1(p_talent_id,p_profile_id,p_profile_revision);
  for v_doc in select value from jsonb_array_elements(coalesce(p_documents,'[]')) loop
   select * into v_document from public.talent_documents where id=(v_doc->>'documentId')::uuid and talent_id=p_talent_id and not is_deleted for share;
   if not found then raise exception 'assignment_document_not_found'; end if;
   if coalesce(v_document.revision,1)<>coalesce((v_doc->>'revision')::bigint,0) then raise exception 'assignment_document_revision_conflict'; end if;
   v_documents:=v_documents||jsonb_build_array(to_jsonb(v_document));
  end loop;
  -- Legacy resumes without a document row remain part of the same default-sharing
  -- contract. An explicit profile-only assignment never adds a file implicitly.
  if p_source->'defaultAcceptance'='true'::jsonb
   and nullif(v_profile#>>'{snapshot,talentUser,resume_storage_path}','') is not null
   and not exists(select 1 from public.talent_documents where talent_id=p_talent_id and kind='resume') then
   v_documents:=v_documents||jsonb_build_array(jsonb_build_object(
    'id',md5(p_talent_id::text||':'||p_role_id::text||':'||(v_profile#>>'{snapshot,talentUser,resume_storage_path}'))::uuid,
    'talent_id',p_talent_id,'revision',1,'file_name',coalesce(v_profile#>>'{snapshot,talentUser,resume_file_name}','Resume'),
    'kind','resume','origin_type','legacy_upload','is_primary',true,'is_public',true,'is_deleted',false,
    'storage_path',v_profile#>>'{snapshot,talentUser,resume_storage_path}',
    'extracted_text',v_profile#>>'{snapshot,talentUser,resume_text}','created_at',now(),
    'content_type','application/octet-stream'));
  end if;

 elsif p_action<>'clear' then raise exception 'unknown_assignment_action'; end if;
 insert into public.talent_role_materials(talent_id,role_id,revision,action,profile_id,profile_revision,profile_snapshot,documents,source,operation_id)
 values(p_talent_id,p_role_id,coalesce(v_current.revision,0)+1,p_action,(v_profile->>'profileId')::uuid,(v_profile->>'revision')::bigint,v_profile->'snapshot',v_documents,p_source,p_operation_id) returning * into v_saved;
 return to_jsonb(v_saved);
end $$;
