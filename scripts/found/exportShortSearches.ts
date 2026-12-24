/**
 * Prints the words members' Harpers searched found/ for and came up short on, in the shape the collector reads:
 *   npx tsx --tsconfig scripts/tsconfig.json scripts/found/exportShortSearches.ts > requests.json
 *   python -m data_sc.opportunities.run collect --sources post_search --requests requests.json ...
 * Only words that at least SHORT_SEARCH.minPeople people came up short on in the last week are printed; nothing
 * about who searched. Reads the connection store, writes nothing.
 */
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { shortSearchRequests } from "@/lib/connections/found";
import { connectionStore } from "@/lib/connections/store";

async function main() {
  const store = await connectionStore(getTalentSupabaseAdmin());
  process.stdout.write(`${JSON.stringify(await shortSearchRequests(store), null, 1)}\n`);
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
