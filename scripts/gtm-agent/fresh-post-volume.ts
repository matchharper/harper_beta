/**
 * 링크드인 최신 글 양 재기 (GTM #5, Shaun 12/2: "읽는 양을 최대로 하면 얼마나?"). For a list of wordings, treg's
 * LinkedIn post search (the tool and parameters GTM #5 uses: freshPosts.ts) newest first, posted in the last 24 hours,
 * page after page until the day runs out or --pages: how many posts and authors one day holds per wording, how much
 * the wordings overlap, and (with DATABASE_URL) how many authors GTM #5 has not met yet. With the share of posts the
 * judge keeps (12/1: 58 of 520, 11%), it bounds how many seekers a day the search can reach.
 *
 *   npx tsx scripts/gtm-agent/fresh-post-volume.ts                                   (the 60 default wordings, up to 5 pages)
 *   npx tsx scripts/gtm-agent/fresh-post-volume.ts --pages 3 --wordings words.txt    (one wording a line)
 *   options: --out <dir> (default ./output/fresh-post-volume/<time>), --max-usd 2, --parallel 4
 *
 * Needs TREG_API_KEY (or TREG_TOKEN) in .env.local; DATABASE_URL is optional (a read-only transaction over
 * gtm_agent_people's LinkedIn profiles of the last 30 days). Cost: $0.002 a page, 60 wordings × 5 pages at most $0.6;
 * no new page after --max-usd. Writes nothing anywhere but the out dir: report.md and results.json (counts), and
 * samples.md (a few posts per wording with their authors' headlines, no names, for reading by hand: keep it on the
 * machine).
 */
import { config } from "dotenv";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";

config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
};
const PAGES = Math.max(1, Math.min(20, Number(arg("pages", "5")) || 5));
const MAX_USD = Math.max(0.01, Number(arg("max-usd", "2")) || 2);
const PARALLEL = Math.max(1, Math.min(8, Number(arg("parallel", "4")) || 4));
const OUT = arg("out", `./output/fresh-post-volume/${new Date().toISOString().replace(/[:.]/g, "-")}`);
const TIMEOUT_MS = 45_000;
const DAY_MS = 86_400_000;
const CALL_URL = "https://treg.to/call/";

const EN_PHRASES = ["open to work", "looking for my next role", "actively looking for new opportunities", "I was laid off", "#opentowork"];
const EN_ROLES = [
  "", "software engineer", "backend engineer", "frontend engineer", "data engineer", "machine learning engineer", "data scientist",
  "devops engineer", "product manager", "product designer",
];
const KO_WORDINGS = [
  "구직 중", "이직 준비 중", "새로운 기회를 찾고 있습니다", "구직 중 개발자", "이직 준비 중 백엔드 개발자", "프론트엔드 개발자 구직",
  "데이터 엔지니어 이직", "프로덕트 디자이너 구직", "PM 이직 준비", "새로운 도전을 찾고 있습니다",
];
const DEFAULT_WORDINGS = [...EN_PHRASES.flatMap((phrase) => EN_ROLES.map((role) => `${phrase} ${role}`.trim())), ...KO_WORDINGS];

type PageFacts = { page: number; elements: number; posts: number; newestHours: number | null; oldestHours: number | null; costUsd: number };
type WordingResult = {
  wording: string; pages: PageFacts[]; posts: number; authors: string[]; dayRanOut: boolean; error: string | null;
  /** Posts a day for this wording: all of them when the day ran out, else posts / the hours reached × 24. */
  perDay: number | null;
};

const handleOf = (url: string) => url.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1]?.toLowerCase() ?? null;

async function main() {
  const token = process.env.TREG_API_KEY?.trim() || process.env.TREG_TOKEN?.trim();
  if (!token) {
    console.error(".env.local needs TREG_API_KEY (or TREG_TOKEN).");
    process.exit(1);
  }
  const { freshPostCost, freshPostElements, freshPostSearchUrl, readFreshPostPaging, readFreshPosts } =
    await import("../../src/lib/gtmPlays/agent/freshPosts");
  const file = arg("wordings", "");
  const wordings = file
    ? [...new Set(readFileSync(file, "utf8").split("\n").map((line) => line.trim()).filter(Boolean))]
    : DEFAULT_WORDINGS;
  mkdirSync(OUT, { recursive: true });
  console.log(`${wordings.length} wordings, up to ${PAGES} pages each, last 24 hours, stop at $${MAX_USD}. Out: ${OUT}`);

  let spent = 0;
  const now = Date.now();
  const samples: string[] = [];
  const hoursAgo = (iso: string | null) => (iso ? Math.round(((now - Date.parse(iso)) / 3_600_000) * 10) / 10 : null);

  async function measure(wording: string): Promise<WordingResult> {
    const result: WordingResult = { wording, pages: [], posts: 0, authors: [], dayRanOut: false, error: null, perDay: null };
    const authors = new Set<string>();
    let pageToken: string | null = null;
    for (let page = 1; page <= PAGES; page += 1) {
      if (spent >= MAX_USD) { result.error = "max-usd"; break; }
      let body: unknown;
      let costUsd = 0;
      let posts: ReturnType<typeof readFreshPosts>;
      try {
        const response = await fetch(freshPostSearchUrl(CALL_URL, wording, 1, page, pageToken), {
          method: "GET", headers: { "X-Treg-Token": token!, "X-Treg-Route-Max-Cost": "0.01" }, signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const micro = response.headers.get("x-treg-cost-micro");
        costUsd = micro === null ? 0 : freshPostCost(micro);
        spent += costUsd;
        const text = await response.text();
        if (!response.ok) throw new Error(`${response.status} ${text.slice(0, 120)}`);
        body = JSON.parse(text);
        posts = readFreshPosts(body, 1_000);
      } catch (error) {
        result.error = `page ${page}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 200);
        break;
      }
      const elements = freshPostElements(body);
      const dates = posts.map((post) => post.publishedDate).filter((date): date is string => Boolean(date)).sort();
      result.pages.push({
        page, elements, posts: posts.length, costUsd,
        newestHours: hoursAgo(dates[dates.length - 1] ?? null), oldestHours: hoursAgo(dates[0] ?? null),
      });
      for (const post of posts) {
        const handle = handleOf(post.author);
        if (handle) authors.add(handle);
      }
      result.posts += posts.length;
      if (page === 1) {
        for (const post of posts.slice(0, 4)) {
          // The headline (after the name in the title) and the post's start: no names, no links.
          const headline = post.title.split(" · ").slice(1).join(" · ");
          const start = post.text.split("\n").slice(1).join(" ").replace(/\S+@\S+/g, "<email>").slice(0, 280);
          samples.push(`- **${wording}** · ${hoursAgo(post.publishedDate) ?? "?"}h · ${headline || "(no headline)"}\n  ${start}`);
        }
      }
      const paging = readFreshPostPaging(body);
      const tooOld = dates.length > 0 && now - Date.parse(dates[0]) > DAY_MS;
      if (elements < 50 || !paging.token || (paging.totalPages !== null && page >= paging.totalPages) || tooOld) {
        result.dayRanOut = true;
        break;
      }
      pageToken = paging.token;
    }
    result.authors = [...authors];
    const reached = Math.max(...result.pages.map((page) => page.oldestHours ?? 0), 0);
    result.perDay = result.dayRanOut ? result.posts : reached > 0 ? Math.round((result.posts / reached) * 24) : null;
    return result;
  }

  const results: WordingResult[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, wordings.length) }, async () => {
    while (next < wordings.length) {
      const wording = wordings[next++];
      const result = await measure(wording);
      results.push(result);
      console.log(`${wording}: ${result.pages.length} pages, ${result.posts} posts, ${result.authors.length} authors${result.dayRanOut ? " (day ran out)" : ""}${result.error ? ` · ${result.error}` : ""}`);
    }
  }));
  results.sort((a, b) => wordings.indexOf(a.wording) - wordings.indexOf(b.wording));

  // Who GTM #5 has met in the last 30 days (LinkedIn profiles), read-only, when the database is reachable.
  let known: Set<string> | null = null;
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const sql = postgres(databaseUrl, {
      max: 1, prepare: false, connect_timeout: 10,
      ...(/supabase\.(co|com)|pooler\.supabase/i.test(databaseUrl) ? { ssl: "require" as const } : {}),
    });
    try {
      const rows = await sql.begin("read only", async (tx) => {
        await tx`set local statement_timeout = '20s'`;
        return tx<Array<{ url: string }>>`
          select coalesce(profile_url, contact_url) as url from public.gtm_agent_people
          where created_at > now() - interval '30 days' and coalesce(profile_url, contact_url) ilike '%linkedin.com/in/%'
        `;
      }) as Array<{ url: string }>;
      known = new Set(rows.map((row) => handleOf(row.url)).filter((handle): handle is string => Boolean(handle)));
    } catch (error) {
      console.warn("known authors not read:", error instanceof Error ? error.message : String(error));
    } finally {
      await sql.end();
    }
  }

  const byAuthor = new Map<string, number>();
  for (const result of results) for (const author of result.authors) byAuthor.set(author, (byAuthor.get(author) ?? 0) + 1);
  const allAuthors = [...byAuthor.keys()];
  const newAuthors = known ? allAuthors.filter((author) => !known!.has(author)) : null;
  const shared = allAuthors.filter((author) => (byAuthor.get(author) ?? 0) > 1).length;
  const perDaySum = results.reduce((sum, result) => sum + (result.perDay ?? 0), 0);
  const ranOut = results.filter((result) => result.dayRanOut).length;

  const report = [
    `# 링크드인 최신 글 양 (${new Date(now).toISOString()})`,
    "",
    `- wordings: ${results.length} (the day's posts ran out within ${PAGES} pages for ${ranOut})`,
    `- pages read: ${results.reduce((sum, result) => sum + result.pages.length, 0)}, cost $${spent.toFixed(3)}`,
    `- posts read (people's posts, last 24h): ${results.reduce((sum, result) => sum + result.posts, 0)}`,
    `- different authors: ${allAuthors.length} (${shared} found by two wordings or more)`,
    newAuthors ? `- authors GTM #5 has not met in the last 30 days: ${newAuthors.length}` : "- authors GTM #5 has met: not read (no DATABASE_URL)",
    `- posts a day, wordings added up (a wording whose day did not run out: posts / hours reached × 24): about ${perDaySum}`,
    `- with 12/1's kept share (58 of 520, 11%): about ${Math.round(perDaySum * 0.11)} seekers a day before overlap`,
    "",
    "| wording | pages | posts | authors | newest h | oldest h | posts a day | |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...results.map((result) => {
      const newest = result.pages[0]?.newestHours ?? null;
      const oldest = Math.max(...result.pages.map((page) => page.oldestHours ?? 0), 0);
      return `| ${result.wording} | ${result.pages.length} | ${result.posts} | ${result.authors.length} | ${newest ?? ""} | ${oldest || ""} | ${result.perDay ?? ""} | ${result.dayRanOut ? "day ran out" : ""}${result.error ? ` ${result.error}` : ""} |`;
    }),
  ].join("\n");
  writeFileSync(path.join(OUT, "report.md"), `${report}\n`);
  writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ at: new Date(now).toISOString(), pages: PAGES, spentUsd: spent, results: results.map(({ authors, ...rest }) => ({ ...rest, authors: authors.length })) }, null, 2));
  writeFileSync(path.join(OUT, "samples.md"), `# Samples (keep on this machine)\n\n${samples.join("\n")}\n`);
  console.log(`\n${report}\n\nWritten to ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
