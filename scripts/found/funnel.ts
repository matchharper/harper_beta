/**
 * Prints the member half of the counts from collected post to answer (people weighed for, answers, runs started):
 *   npx tsx --tsconfig scripts/tsconfig.json scripts/found/funnel.ts
 * The collector half is `python -m data_sc.opportunities.run scorecard --funnel --json`. Reads the connection store,
 * writes nothing, names nobody.
 */
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { foundFunnel } from "@/lib/connections/found";
import { connectionStore } from "@/lib/connections/store";

async function main() {
  const store = await connectionStore(getTalentSupabaseAdmin());
  process.stdout.write(`${JSON.stringify(await foundFunnel(store), null, 1)}\n`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
