-- Each person's first level score of each posting, without the evaluation's evidence (2026-12-11).
--
-- A periodic run's search scores only its likeliest postings, and reads what other people were scored on them to
-- tell which those are (src/lib/career/matching/predictedFit.ts). talent_external_evaluations keeps about 5 KB of
-- evidence with every score, so reading one posting's scores there touches a table page per row: the scores of
-- 297 postings took 7.6 s to read on a cold cache, and those of the people who scored them 27.7 s (2026-12-11).
-- This table holds the same scores in rows that are read from its indexes alone.
--
-- Rows come from the trigger below. Scores given before it exists are copied once by
-- scripts/backfillTalentRoleScores.ts; until then a search finds too little history and scores everything, as before.
create table public.talent_role_scores (
  role_id uuid not null references public.company_roles(role_id) on delete cascade,
  talent_id uuid not null references public.talent_users(user_id) on delete cascade,
  score real not null,
  scored_at timestamptz not null,
  primary key (role_id, talent_id) include (score, scored_at)
);
create index talent_role_scores_talent on public.talent_role_scores (talent_id, scored_at desc) include (role_id, score);

alter table public.talent_role_scores enable row level security;
revoke all on public.talent_role_scores from public, anon, authenticated;
grant all on public.talent_role_scores to service_role;

-- The level score of a Harper search (assessment.rank, contract.ts levelRank). Evaluations without it (the Worker
-- engine's rubric, companies) are on another scale and are not kept. A posting scored again keeps its first score.
-- Security definer, and any error is swallowed: whichever role saves an evaluation, keeping its score must not be
-- what fails the save (two saves of the same pairs in opposite order could otherwise deadlock here).
create function public.keep_talent_role_score() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role_id is not null and jsonb_typeof(new.assessment->'rank') = 'number' then
    insert into public.talent_role_scores (role_id, talent_id, score, scored_at)
    values (new.role_id, new.talent_id, (new.assessment->>'rank')::real, new.evaluated_at)
    on conflict (role_id, talent_id) do nothing;
  end if;
  return null;
exception when others then
  return null;
end $$;

create trigger talent_external_evaluations_keep_score
after insert on public.talent_external_evaluations
for each row execute function public.keep_talent_role_score();
