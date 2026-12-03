/**
 * Writes the shared role summary (company_roles.summary[lang]: labeled sections and their text) for active external
 * postings that were recommended at least once and have none in that language. It calls the summary generator the
 * recommendation path uses (externalRecommendationsV2 generateSummaries) and its save; re-running picks up whatever
 * is still missing (2026-12-01, docs/career-recommendation-speed-design-ko.md 3.5).
 *
 *   node --import tsx scripts/backfillRoleSummaries.ts [--languages ko,en] [--limit N] [--parallel 4] [--dry-run]
 *
 * --dry-run generates without saving and prints the sections.
 */
import { config } from "dotenv";

config({ path: ".env.local" });

const argValue = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const dryRun = process.argv.includes("--dry-run");
const languages = (argValue("languages") ?? "ko,en").split(",").map((value) => value.trim())
  .filter((value): value is "ko" | "en" => value === "ko" || value === "en");
const limit = Number(argValue("limit") ?? 20_000);
const parallel = Math.max(1, Number(argValue("parallel") ?? 4));
const CHUNK = 100;

/** Active external postings recommended at least once with no summary in this language; test fixtures are left out. */
const targetSql = (language: "ko" | "en") => `SELECT cr.role_id::text AS role_id FROM public.company_roles cr
  WHERE cr.status = 'active' AND cr.is_expired IS NOT TRUE AND cr.source_type = 'external'
    AND lower(coalesce(cr.information->>'testOnly', 'false')) <> 'true'
    AND nullif(btrim(cr.summary->'${language}'->>'content'), '') IS NULL
    AND EXISTS (SELECT 1 FROM public.talent_opportunity_recommendation t WHERE t.role_id = cr.role_id)
  ORDER BY cr.role_id`;

async function main() {
  const { supabaseServer } = await import("@/lib/supabaseServer");
  const { executeSql, ROLE_SELECT, ROLE_JOINS } = await import("@/lib/externalRecommendationsV2/retrieval");
  const { roleCard, attachCompanyContextToCards } = await import("@/lib/talentOnboarding/jobPostingRecommendations");
  const { generateSummaries } = await import("@/lib/externalRecommendationsV2/engine");
  const admin = supabaseServer as never;
  for (const language of languages) {
    const ids = (await executeSql<{ role_id: string }>(admin, targetSql(language), limit)).map((row) => row.role_id);
    console.log(`[${language}] ${ids.length} postings without a summary`);
    const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, index) => ids.slice(index * CHUNK, (index + 1) * CHUNK));
    const started = Date.now();
    let next = 0, done = 0, written = 0, failed = 0;
    const work = async () => {
      while (next < chunks.length) {
        const part = chunks[next++];
        try {
          // The whole posting text, as the save compares it with the stored one.
          const rows = await executeSql(admin, `SELECT ${ROLE_SELECT} FROM public.company_roles cr ${ROLE_JOINS}
            WHERE cr.role_id = ANY(ARRAY[${part.map((id) => `'${id}'::uuid`).join(",")}])`, part.length);
          const cards = await attachCompanyContextToCards({ admin, cards: (rows as never[]).map(roleCard) });
          // Read after the await: the workers run at once, and `written += await …` would add to a stale total.
          const count = await generateSummaries({ admin, userId: "role-summary-backfill", surface: "worker", language, dryRun }, cards);
          written += count;
          if (dryRun) for (const card of cards)
            console.log(`--- ${card.roleId} ${card.row.role_name ?? ""}\n${JSON.stringify((card.roleSummary?.[language] as { sections?: unknown } | undefined)?.sections ?? null, null, 2)}`);
        } catch (error) {
          failed += part.length;
          console.warn(`[${language}] chunk failed`, error instanceof Error ? error.message : String(error));
        }
        done++;
        console.log(`[${language}] ${done}/${chunks.length} chunks · ${written} written · ${failed} in failed chunks · ${Math.round((Date.now() - started) / 1000)}s`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel, chunks.length) }, work));
  }
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
