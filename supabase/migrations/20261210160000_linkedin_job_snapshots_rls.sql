-- linkedin_job_snapshots was the one public table with row level security off, so anyone holding the public (anon) key
-- could read and change it (Supabase security advisory). Nothing reads it with the anon or authenticated key: harper_beta
-- has no reference to it, and pg_stat_statements records no query on it. It now follows the 170 service-role-only
-- tables: RLS on, no policy. service_role and the table owner bypass RLS, so server code and scripts keep working.
alter table public.linkedin_job_snapshots enable row level security;
