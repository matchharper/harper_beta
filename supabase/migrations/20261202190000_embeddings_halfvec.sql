-- Embeddings are stored as halfvec (2 bytes a dimension) instead of vector (4 bytes).
--
-- text-embedding-3-small returns values that half precision holds exactly: on 2026-12-02 every sampled
-- value in these columns (500 rows each, 5,000 rows of career_company_search) was unchanged by
-- ::halfvec::vector, and exact searches over all 118,963 company vectors returned the same 300
-- companies in the same order for 75 recent company searches. So nothing a search or a score reads
-- changes; the tables and their HNSW indexes take half the space and stay in shared_buffers longer.
--
-- Callers need no change: vector casts to halfvec implicitly, so a '[...]'::vector argument compared
-- with a halfvec column uses the halfvec operator and its index, and JSON text written to the column
-- is read as halfvec. Functions keep their vector parameters for the same reason.
--
-- Left as they are: job_title_embeddings (1024 dimensions from another model; its values change under
-- halfvec) and company_roles.title_embedding (production search still reads its per-condition HNSW
-- indexes; role_search already holds it as halfvec).
--
-- Live database: run each block as written, outside a transaction, one table at a time. The ALTER
-- rewrites the table under an exclusive lock (seconds for the small tables, under a minute for the
-- 1 GB ones); a search on that table meanwhile scans it without the index until the index is rebuilt.
-- The ALTER gives up after 5 s of waiting for its lock instead of queueing every query behind it. The
-- index builds run without that limit: a concurrent build waits for older transactions to end, and one
-- that times out leaves an invalid index behind (drop it concurrently and build it again).
-- Applied to the live database on 2026-12-02: the ALTERs held their locks 0.2 s to 112 s (career_resource_index,
-- 647k rows, the longest); the tables went from 3.4 GB to 1.9 GB and their vector indexes from 2.5 GB to 1.2 GB.

set statement_timeout = 0;

-- 1. service_answer_examples (90 rows)
set lock_timeout = '5s';
begin;
drop index if exists public.service_answer_examples_embedding_hnsw_idx;
alter table public.service_answer_examples alter column embedding type public.halfvec(1536) using embedding::public.halfvec(1536);
commit;
set lock_timeout = 0;
create index concurrently if not exists service_answer_examples_embedding_hnsw_idx
  on public.service_answer_examples using hnsw (embedding public.halfvec_cosine_ops);

-- 2. talent_contexts (no vector index)
set lock_timeout = '5s';
alter table public.talent_contexts alter column embedding type public.halfvec(1536) using embedding::public.halfvec(1536);

-- 3. career_company_search (company search by description and similarity)
set lock_timeout = '5s';
begin;
drop index if exists public.career_company_search_vector;
alter table public.career_company_search alter column embedding type public.halfvec(1536) using embedding::public.halfvec(1536);
commit;
set lock_timeout = 0;
create index concurrently if not exists career_company_search_vector
  on public.career_company_search using hnsw (embedding public.halfvec_cosine_ops);

-- 4. talent_profile_chunk_embeddings
set lock_timeout = '5s';
begin;
drop index if exists public.talent_profile_chunk_embeddings_hnsw;
alter table public.talent_profile_chunk_embeddings alter column embedding type public.halfvec(1536) using embedding::public.halfvec(1536);
commit;
set lock_timeout = 0;
create index concurrently if not exists talent_profile_chunk_embeddings_hnsw
  on public.talent_profile_chunk_embeddings using hnsw (embedding public.halfvec_cosine_ops);

-- 5. career_resource_index
set lock_timeout = '5s';
begin;
drop index if exists public.career_resource_index_vector;
alter table public.career_resource_index alter column embedding type public.halfvec(1536) using embedding::public.halfvec(1536);
commit;
set lock_timeout = 0;
create index concurrently if not exists career_resource_index_vector
  on public.career_resource_index using hnsw (embedding public.halfvec_cosine_ops) where (chunk_key <> '@source'::text);
