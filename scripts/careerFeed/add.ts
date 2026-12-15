/**
 * Saves items the scheduled editor found to the Career feed's shared list (docs/career-feed-editor-ko.md).
 * The file is a JSON array of items (src/lib/career/feed/sources/editor.ts, foundItemSchema). Prints what was
 * saved and what was not, with the reason. An item whose page another source already put on the list is not
 * saved again; the editor's own earlier item for the same page is updated.
 *
 *   node --env-file=.env.local --import tsx scripts/careerFeed/add.ts items.json [--dry-run]
 */
import { readFileSync } from "node:fs";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { feedDb, mergeDrafts, readFeedRows, saveFeedDrafts } from "@/lib/career/feed/refresh";
import { draftsFromFound } from "@/lib/career/feed/sources/editor";
import { feedUrlKey } from "@/lib/career/feed/types";

async function main() {
  const file = process.argv.slice(2).find(arg => !arg.startsWith("--"));
  if (!file) throw new Error("usage: add.ts items.json [--dry-run]");
  const items = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(items)) throw new Error("the file must hold a JSON array of items");
  const admin = getTalentSupabaseAdmin(), now = new Date();
  const found = await draftsFromFound({ admin, items, now });
  const live = await readFeedRows<{ source: string; url: string | null }>((from, to) => feedDb(admin).from("career_feed_items")
    .select("source,url").gt("expires_at", now.toISOString()).order("id").range(from, to));
  const others = new Map<string, string>();
  for (const row of live) if (row.url) others.set(feedUrlKey(row.url), row.source);
  const dropped = [...found.dropped];
  const drafts = mergeDrafts([found.drafts]).filter(draft => {
    const source = others.get(feedUrlKey(draft.url!));
    if (!source || source === draft.source) return true;
    dropped.push({ title: draft.title, why: `already on the list from ${source}` });
    return false;
  });
  for (const draft of found.drafts) if (!drafts.includes(draft) && !dropped.some(item => item.title === draft.title)) dropped.push({ title: draft.title, why: "same page as another item in this file" });
  const dryRun = process.argv.includes("--dry-run");
  if (!dryRun && drafts.length) await saveFeedDrafts(admin, drafts, now);
  console.log(`${dryRun ? "would save" : "saved"} ${drafts.length}`);
  for (const draft of drafts) console.log(`  ${draft.kind} | ${draft.title}${draft.companyWorkspaceId ? " | company linked" : ""} | until ${draft.expiresAt.slice(0, 10)}`);
  if (dropped.length) console.log(`not saved ${dropped.length}`);
  for (const item of dropped) console.log(`  ${item.title} | ${item.why}`);
}

main().then(() => process.exit(0), error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
