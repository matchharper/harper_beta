-- external_jd_url = ANY(...) and external_jd_url LIKE 'prefix%' (data_sc
-- existing-role lookups, web saveJobPosting / job link import) had no index and
-- read the whole 531 MB heap on every call. It is an identity lookup whose shape
-- does not change with search input. Search filtering does not get new indexes;
-- it moves to a search table (docs/company-roles-search-table-design-ko.md).
-- Longest stored URL on 2026-11-28 was 713 bytes.
--
-- The collector's (source_provider, source_job_id) lookup needs no index: the
-- data_sc release of 2026-11-28 adds source_type = 'external' and uses
-- company_roles_external_source_job_uidx.
--
-- Live database: run the statement as written, outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS company_roles_external_jd_url_idx
  ON public.company_roles (external_jd_url text_pattern_ops);
