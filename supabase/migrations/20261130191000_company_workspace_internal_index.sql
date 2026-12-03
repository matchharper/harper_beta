-- Every Career search leaves out Harper-connected (internal) companies first
-- (externalRecommendationsV2/roleSearchSql.ts, excluded_companies). Without an index that read scanned
-- all of company_workspace (~7,000 pages, 40-80 ms) for its 30 internal rows.
create index if not exists company_workspace_internal_idx
  on public.company_workspace (company_workspace_id)
  where is_internal;
