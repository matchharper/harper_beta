/**
 * Fills public.talent_role_scores from the evaluations saved before its trigger existed
 * (supabase/migrations/20261211120000_talent_role_scores.sql): each person's first level score of each posting.
 * predictedFit.ts reads that table to choose which postings a periodic run's search scores; until a person's rows
 * are there, their searches score everything, as before.
 *
 *   node --import tsx scripts/backfillTalentRoleScores.ts [--parallel 4] [--after <talent uuid>] [--limit N] [--dry-run]
 *
 * It goes person by person in user_id order and prints the last one done, so a stopped run continues with --after.
 * Rows already there are left alone (the trigger may have written a later score of the same posting meanwhile), so
 * running it twice changes nothing. --dry-run reads and counts without writing.
 */
import { config } from "dotenv";

config({ path: ".env.local" });

const argValue = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const dryRun = process.argv.includes("--dry-run");
const parallel = Math.max(1, Number(argValue("parallel") ?? 4));
const limit = Number(argValue("limit") ?? Infinity);
const after = argValue("after") ?? "00000000-0000-0000-0000-000000000000";
if (!/^[0-9a-f-]{36}$/i.test(after)) throw new Error("--after takes a talent uuid");

/** One read's rows; a person with more is read again from the last posting. */
const PAGE = 5_000;
const WRITE = 1_000;

/** A dropped connection fails every call at once (2026-12-04), so wait it out. */
async function withRetry<T>(label: string, run: () => Promise<T>, attempts = 6): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`${label} attempt ${attempt} failed, retrying in ${20 * attempt}s:`, error instanceof Error ? error.message : String(error));
      await new Promise((resolve) => setTimeout(resolve, 20_000 * attempt));
    }
  }
}

async function main() {
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { executeSql } = await import("@/lib/externalRecommendationsV2/retrieval");
  const admin = getTalentSupabaseAdmin();

  // People with at least one evaluation of a posting, in id order.
  const people = (await withRetry("people", () => executeSql<{ talent_id: string }>(admin, `
    SELECT u.user_id::text AS talent_id FROM public.talent_users u
    WHERE u.user_id > '${after}'::uuid
      AND EXISTS (SELECT 1 FROM public.talent_external_evaluations e WHERE e.talent_id = u.user_id AND e.role_id IS NOT NULL)
    ORDER BY u.user_id`, 100_000))).map(row => row.talent_id).slice(0, limit);
  console.log(`${people.length} people to read${dryRun ? " (dry run)" : ""}`);

  let done = 0, written = 0;
  const one = async (talentId: string) => {
    let last = "00000000-0000-0000-0000-000000000000", scores = 0;
    for (;;) {
      const rows = await withRetry(`read ${talentId}`, () => executeSql<{ role_id: string; score: number; scored_at: string }>(admin, `
        SELECT DISTINCT ON (e.role_id) e.role_id::text AS role_id, (e.assessment->>'rank')::real AS score, e.evaluated_at AS scored_at
        FROM public.talent_external_evaluations e
        WHERE e.talent_id = '${talentId}'::uuid AND e.role_id > '${last}'::uuid
          AND jsonb_typeof(e.assessment->'rank') = 'number'
        ORDER BY e.role_id, e.evaluated_at`, PAGE));
      if (!rows.length) break;
      scores += rows.length;
      if (!dryRun) {
        for (let i = 0; i < rows.length; i += WRITE) {
          const chunk = rows.slice(i, i + WRITE).map(row => ({ role_id: row.role_id, talent_id: talentId, score: row.score, scored_at: row.scored_at }));
          await withRetry(`write ${talentId}`, async () => {
            const { error } = await (admin.from as any)("talent_role_scores")
              .upsert(chunk, { onConflict: "role_id,talent_id", ignoreDuplicates: true });
            if (error) throw new Error(error.message);
          });
        }
      }
      last = rows[rows.length - 1].role_id;
      if (rows.length < PAGE) break;
    }
    done++;
    written += scores;
    if (done % 50 === 0 || done === people.length) console.log(`${done}/${people.length} people, ${written} scores, last ${talentId}`);
  };

  // In order, a few at a time: the last id printed is then a safe place to continue from.
  for (let i = 0; i < people.length; i += parallel) await Promise.all(people.slice(i, i + parallel).map(one));
  console.log(`${dryRun ? "would write" : "wrote"} ${written} scores for ${done} people`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
