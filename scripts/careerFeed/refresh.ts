/**
 * Runs the Career feed's daily refresh from this machine and prints what each collector found.
 * Nothing is saved unless --save is given (the feed tables must exist for that).
 *
 *   node --env-file=.env.local --import tsx scripts/careerFeed/refresh.ts [--only luma,dev_event] [--out file.json] [--save]
 */
import { writeFileSync } from "node:fs";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { FEED_COLLECTORS, refreshCareerFeed, type FeedCollector } from "@/lib/career/feed/refresh";

const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const only = option("--only")?.split(",").map(key => key.trim()).filter((key): key is FeedCollector => (FEED_COLLECTORS as readonly string[]).includes(key));
  const result = await refreshCareerFeed({
    admin: getTalentSupabaseAdmin(),
    dryRun: !process.argv.includes("--save"),
    only,
  });
  console.log(JSON.stringify({ ran: result.ran, collected: result.collected, saved: result.saved, report: result.report }, null, 2));
  const byKind: Record<string, number> = {};
  for (const draft of result.drafts) byKind[`${draft.kind} · ${draft.source}`] = (byKind[`${draft.kind} · ${draft.source}`] ?? 0) + 1;
  console.log(byKind);
  const out = option("--out");
  if (out) writeFileSync(out, JSON.stringify(result.drafts, null, 2));
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
