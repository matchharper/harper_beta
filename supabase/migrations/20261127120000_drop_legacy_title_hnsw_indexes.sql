-- Drops the 19 original company_roles_searchable*_title_hnsw_idx graphs
-- (about 1.7 GB). Role search has used the company_roles_search_*_b* graphs
-- since 2026-10-23: a search plan needs at least one country, and a country
-- always takes the bucket graphs. Every non-HOT company_roles write still
-- inserted into these graphs (four of the six a Korean or US posting belonged to).
--
-- Readers left: the global pair also served the two internal /ops search
-- debugging screens (title similarity, search comparison without countries),
-- which now scan exactly.
--
-- Live database: run each statement as DROP INDEX CONCURRENTLY outside a
-- transaction before recording this migration.
-- Restore: titleIndexSql(country, excludeIntern, true) in
-- src/lib/externalRecommendationsV2/indexedTitleSearch.ts builds the same definitions.
SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS public.company_roles_searchable_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_ae_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_ae_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_au_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_au_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_ca_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_ca_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_gb_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_gb_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_hk_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_hk_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_jp_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_kr_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_kr_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_sg_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_sg_no_intern_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_us_title_hnsw_idx;
DROP INDEX IF EXISTS public.company_roles_searchable_us_no_intern_title_hnsw_idx;
