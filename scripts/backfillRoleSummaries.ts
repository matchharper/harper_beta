/**
 * Writes the shared role summary (company_roles.summary[lang]: labeled sections and their text) for active external
 * postings that were recommended at least once and have none in that language. It calls the summary generator the
 * recommendation path uses (externalRecommendationsV2 generateSummaries) and its save; re-running picks up whatever
 * is still missing (2026-12-01, docs/career-recommendation-speed-design-ko.md 3.5).
 *
 *   node --import tsx scripts/backfillRoleSummaries.ts [--languages ko,en] [--limit N] [--parallel 4] [--dry-run]
 *
 * --dry-run generates without saving and prints the sections.
 *
 * --by-location --providers zighang,vc_portfolio instead targets every open posting of those sources, in the one
 * language its location calls for: Korean for a posting in Korea, English elsewhere, and for a posting with no
 * country the language of its source's market (Zighang Korean, the others English). Recommended or not (2026-12-04).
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
const byLocation = process.argv.includes("--by-location");
const providers = (argValue("providers") ?? "zighang,vc_portfolio").split(",").map((value) => value.trim())
  .filter((value) => /^[a-z_]+$/.test(value));
const CHUNK = 100;

/** Active external postings recommended at least once with no summary in this language; test fixtures are left out. */
const recommendedSql = (language: "ko" | "en") => `SELECT cr.role_id::text AS role_id FROM public.company_roles cr
  WHERE cr.status = 'active' AND cr.is_expired IS NOT TRUE AND cr.source_type = 'external'
    AND lower(coalesce(cr.information->>'testOnly', 'false')) <> 'true'
    AND nullif(btrim(cr.summary->'${language}'->>'content'), '') IS NULL
    AND EXISTS (SELECT 1 FROM public.talent_opportunity_recommendation t WHERE t.role_id = cr.role_id)
  ORDER BY cr.role_id`;
/** Open postings of the given sources whose location calls for this language and that have no summary in it. */
const byLocationSql = (language: "ko" | "en") => `SELECT cr.role_id::text AS role_id FROM public.company_roles cr
  WHERE cr.source_type = 'external' AND cr.status <> 'ended' AND cr.is_expired IS NOT TRUE
    AND (cr.expires_at IS NULL OR cr.expires_at > now())
    AND cr.source_provider IN (${providers.map((value) => `'${value}'`).join(",")})
    AND lower(coalesce(cr.information->>'testOnly', 'false')) <> 'true'
    AND (CASE WHEN cr.country_code = 'KR' THEN 'ko' WHEN cr.country_code IS NULL AND cr.source_provider = 'zighang' THEN 'ko'
         ELSE 'en' END) = '${language}'
    AND nullif(btrim(cr.summary->'${language}'->>'content'), '') IS NULL
  ORDER BY cr.role_id`;
const targetSql = byLocation ? byLocationSql : recommendedSql;

/** A dropped connection fails every call at once (2026-12-04: two runs lost their remaining chunks within a second), so wait it out. */
async function withRetry<T>(label: string, run: () => Promise<T>, attempts = 8): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`${label} attempt ${attempt} failed, retrying in ${30 * attempt}s:`, error instanceof Error ? error.message : String(error));
      await new Promise((resolve) => setTimeout(resolve, 30_000 * attempt));
    }
  }
}

async function main() {
  const { supabaseServer } = await import("@/lib/supabaseServer");
  const { executeSql, ROLE_SELECT, ROLE_JOINS } = await import("@/lib/externalRecommendationsV2/retrieval");
  const { roleCard, attachCompanyContextToCards } = await import("@/lib/talentOnboarding/jobPostingRecommendations");
  const { generateSummaries } = await import("@/lib/externalRecommendationsV2/engine");
  const admin = supabaseServer as never;
  for (const language of languages) {
    const ids = (await withRetry(`[${language}] list`, () => executeSql<{ role_id: string }>(admin, targetSql(language), limit))).map((row) => row.role_id);
    console.log(`[${language}] ${ids.length} postings without a summary`);
    const chunks = Array.from({ length: Math.ceil(ids.length / CHUNK) }, (_, index) => ids.slice(index * CHUNK, (index + 1) * CHUNK));
    const started = Date.now();
    let next = 0, done = 0, written = 0, failed = 0;
    const work = async () => {
      while (next < chunks.length) {
        const part = chunks[next++];
        try {
          // The whole posting text, as the save compares it with the stored one.
          const cards = await withRetry(`[${language}] read`, async () => {
            const rows = await executeSql(admin, `SELECT ${ROLE_SELECT} FROM public.company_roles cr ${ROLE_JOINS}
              WHERE cr.role_id = ANY(ARRAY[${part.map((id) => `'${id}'::uuid`).join(",")}])`, part.length);
            return attachCompanyContextToCards({ admin, cards: (rows as never[]).map(roleCard) });
          });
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
