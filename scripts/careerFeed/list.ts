/**
 * Prints what is on the Career feed's shared list now, for the scheduled editor to read before it adds to it
 * (docs/career-feed-editor-ko.md): one line per live item, then the newsletter issues already read.
 * Event listings (Luma, Dev-Event, Devpost) are many and are left out unless --all is given. Reads only.
 *
 *   node --env-file=.env.local --import tsx scripts/careerFeed/list.ts [--kind hiring,company] [--all]
 */
import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { feedDb, readFeedRows } from "@/lib/career/feed/refresh";

const LISTINGS = ["luma", "dev_event", "devpost"];
const option = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

async function main() {
  const kinds = option("--kind")?.split(",").map(kind => kind.trim()).filter(Boolean);
  const db = feedDb(getTalentSupabaseAdmin()), now = new Date().toISOString();
  type Row = { kind: string; source: string; title: string; url: string | null; starts_at: string | null; deadline: string | null; published_at: string | null; facts: Record<string, unknown> | null };
  const rows = await readFeedRows<Row>((from, to) => {
    let query = db.from("career_feed_items").select("kind,source,title,url,starts_at,deadline,published_at,facts").gt("expires_at", now);
    if (kinds?.length) query = query.in("kind", kinds);
    if (!process.argv.includes("--all")) query = query.not("source", "in", `(${LISTINGS.join(",")})`);
    return query.order("kind").order("published_at", { ascending: false }).order("id").range(from, to);
  });
  const day = (value: string | null) => value?.slice(0, 10) ?? "";
  for (const row of rows) {
    console.log([row.kind, row.source, row.title, row.url ?? "", row.deadline ? `deadline ${day(row.deadline)}` : row.starts_at ? `starts ${day(row.starts_at)}` : `published ${day(row.published_at)}`].join(" | "));
  }
  const issues = [...new Set(rows.map(row => typeof row.facts?.issue === "string" ? `${row.source.replace(/^editor:/, "")} ${row.facts.issue}` : null).filter(Boolean))];
  console.log(`\n${rows.length} items${process.argv.includes("--all") ? "" : " (event listings left out)"}`);
  console.log(`newsletter issues already read: ${issues.length ? issues.join(", ") : "none"}`);
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
