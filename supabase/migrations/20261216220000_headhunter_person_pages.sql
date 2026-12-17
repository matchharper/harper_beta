-- One person, one file. `pages` is what identifies who a row is about: their LinkedIn, GitHub, Scholar
-- and ORCID pages, their `candid:` and `talent:` ids, and pages they share with others (a lab's members, a
-- paper), where the name has to agree as well. headhunter/src/store.ts writes it from the file's opening
-- lines and from a person's refs. Null means not worked out yet.
create extension if not exists pg_trgm;

alter table public.headhunter_files add column if not exists pages text[];
alter table public.headhunter_people add column if not exists pages text[];

create index if not exists headhunter_files_pages on public.headhunter_files using gin (pages) where path like 'pool/%';
create index if not exists headhunter_people_pages on public.headhunter_people using gin (pages);

-- Words anywhere in what Harper wrote about people, labs and fields.
create index if not exists headhunter_files_words on public.headhunter_files using gin (body gin_trgm_ops);
