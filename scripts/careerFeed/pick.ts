/**
 * Chooses feed items for people from the saved list, or from a file of collected items (refresh.ts --out) when
 * --items is given, without saving anything:
 * the same choice the feed makes when a person opens it, printed with every score.
 *
 *   node --env-file=.env.local --import tsx scripts/careerFeed/pick.ts --users id1,id2 [--items file.json] [--out file.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { chooseFeedItems, feedPersonText, readUnpickedFeedItems, type FeedItemRow } from "@/lib/career/feed/pick";
import type { FeedDraft } from "@/lib/career/feed/types";

const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const admin = getTalentSupabaseAdmin();
  const now = new Date();
  const file = option("--items");
  const drafts = file ? JSON.parse(readFileSync(file, "utf8")) as FeedDraft[] : [];
  const fromFile = drafts.filter(draft => Date.parse(draft.expiresAt) > now.getTime()).map((draft, index): FeedItemRow => ({
    id: `draft-${index}`, kind: draft.kind, source: draft.source, title: draft.title, body: draft.body, url: draft.url,
    company_workspace_id: draft.companyWorkspaceId ?? null, countries: draft.countries ?? null, location: draft.location ?? null,
    starts_at: draft.startsAt ?? null, ends_at: draft.endsAt ?? null, deadline: draft.deadline ?? null, published_at: draft.publishedAt ?? null,
    created_at: draft.publishedAt ?? now.toISOString(), facts: draft.facts ?? {}, localized: draft.localized ?? {},
  }));
  const results = [];
  for (const userId of (option("--users") ?? "").split(",").filter(Boolean)) {
    const started = Date.now();
    const person = await feedPersonText(admin, userId, now);
    // With no file, the saved list is read as a visit would read it. Nothing is saved either way.
    const items = file ? fromFile : await readUnpickedFeedItems(admin, userId, now);
    const result = await chooseFeedItems({ admin, userId, items, now });
    const show = (item: FeedItemRow) => `[${item.kind}·${item.source}] ${item.title.slice(0, 80)}${item.location ? ` (${item.location})` : ""}`;
    console.log(`\n===== ${userId} · ${Math.round((Date.now() - started) / 100) / 10}s · countries ${result.countries.join(",")} · scored ${result.scored.length}/${result.candidates}`);
    console.log(person.text.split("\n").filter(line => /^(Headline|Location|Experience)/.test(line)).slice(0, 5).join("\n"));
    console.log("-- linked");
    for (const row of result.linked) console.log(`  (${row.reason}) ${show(row.item)}`);
    console.log("-- chosen");
    for (const row of result.chosen) console.log(`  ${row.score.toFixed(2)} ${show(row.item)}`);
    console.log("-- next below the line");
    for (const row of result.scored.filter(row => !result.chosen.includes(row)).slice(0, 6)) console.log(`  ${row.score.toFixed(2)} ${show(row.item)}`);
    console.log("-- lowest");
    for (const row of result.scored.slice(-4)) console.log(`  ${row.score.toFixed(2)} ${show(row.item)}`);
    results.push({ userId, person: person.text, ...result });
  }
  const out = option("--out");
  if (out) writeFileSync(out, JSON.stringify(results, null, 2));
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
