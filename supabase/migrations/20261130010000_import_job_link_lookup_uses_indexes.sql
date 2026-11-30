-- import_talent_job_link looked up an existing posting with
-- lower(coalesce(candidate.source_type, '')) = 'external'. That expression does
-- not match the partial index on (source_provider, source_job_id), so the OR of
-- the three identity conditions read the whole company_roles heap (530 MB,
-- 3.7-8.2 s per lookup on 2026-11-30). Stored source_type values are 'external'
-- and 'internal' only. With the plain comparison the lookup combines
-- company_roles_external_source_job_uidx and company_roles_external_jd_url_idx
-- (0.1 ms, same row in six production samples, generic plan).
--
-- Only that predicate changes; privileges and settings are kept.
DO $migration$
DECLARE
  v_old constant text := 'lower(coalesce(candidate.source_type, '''')) = ''external''';
  v_new constant text := 'candidate.source_type = ''external''';
  v_definition text := pg_get_functiondef(
    'public.import_talent_job_link(uuid,text,uuid,uuid,jsonb,jsonb,boolean)'::regprocedure);
  v_found integer := (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old);
BEGIN
  IF v_found <> 1 THEN
    RAISE EXCEPTION 'expected the old predicate once, found %', v_found;
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END
$migration$;
