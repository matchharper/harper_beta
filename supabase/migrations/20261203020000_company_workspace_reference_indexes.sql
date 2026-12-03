-- Deleting or merging a company_workspace looks up every row that points at it.
-- These four tables had no index on company_workspace_id, so each lookup read the
-- whole table (talent_external_evaluations is about 7 GB), and one workspace merge
-- took about 48 seconds. Production got these with CREATE INDEX CONCURRENTLY on
-- 2026-12-03; IF NOT EXISTS keeps this file a no-op there.
create index if not exists talent_external_evaluations_company_workspace_id_idx
  on public.talent_external_evaluations (company_workspace_id);
create index if not exists talent_matching_candidates_company_workspace_id_idx
  on public.talent_matching_candidates (company_workspace_id) where company_workspace_id is not null;
create index if not exists talent_opportunity_recommendation_company_workspace_id_idx
  on public.talent_opportunity_recommendation (company_workspace_id) where company_workspace_id is not null;
create index if not exists talent_opportunity_memberships_company_workspace_id_idx
  on public.talent_opportunity_memberships (company_workspace_id) where company_workspace_id is not null;
