/**
 * Undo one nightly memory review (career_memory_review run): put USER.md rows and Harper's files, goals, notes and
 * journal back as they were before that run, from the copy the run kept (background/memoryReview.ts). Rows someone
 * changed after the run are left as they are and listed. Without --apply it only prints what it would change.
 *
 *   pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/undoMemoryReview.ts --env-file .env.local --run <run id> [--apply]
 *
 * --apply writes to the database in --env-file. A one-time run the review set (schedules/) is not cancelled here.
 */
function option(name: string, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

async function main() {
  const envFile = option("--env-file");
  if (envFile) process.loadEnvFile(envFile);
  const runId = option("--run");
  if (!runId) throw new Error("--run <memory review run id> is needed");
  const apply = process.argv.includes("--apply");
  const { getTalentSupabaseAdmin } = await import("@/lib/talentOnboarding/admin");
  const { restoreMemoryReview } = await import("@/lib/career/background/memoryReview");
  const result = await restoreMemoryReview(getTalentSupabaseAdmin(), runId, { apply });
  console.log(`${apply ? "Undid" : "Would undo"} memory review ${result.runId} for ${result.userId}:`);
  if (!result.actions.length) console.log("- nothing: the run changed no rows, or they were already put back.");
  for (const action of result.actions)
    console.log(`- ${action.op} ${action.table} ${action.id} · ${action.label}${action.op === "keep" ? ` (${action.reason})` : ""}`);
  if (!apply && result.actions.some(action => action.op !== "keep")) console.log("Run again with --apply to change them.");
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
