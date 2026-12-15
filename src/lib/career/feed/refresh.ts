import type { SupabaseClient } from "@supabase/supabase-js";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { collectDevEvent, lumaSlugs } from "./sources/devEvent";
import { collectDevpost } from "./sources/devpost";
import { collectLuma } from "./sources/luma";
import { collectMarketNumbers } from "./sources/market";
import { feedUrlKey, type FeedDraft } from "./types";

/**
 * The daily refresh of the shared feed list (vercel.json cron): what can be read from a public listing or counted
 * with no model. Each collector reads its source and returns items; the items are saved by (source, source_key),
 * so what was collected before is updated and nothing is written twice. A collector that fails is reported and
 * the others still run. No step reads or writes anything about one person.
 *
 * What runs when (Asia/Seoul): the listings (Luma, Dev-Event, Devpost) every day, market numbers on Monday.
 * News that has to be looked for (hiring at scale, what companies are doing, rules, programs, the events a
 * newsletter lists) is not collected here: the scheduled editor finds it and saves it with scripts/careerFeed/add.ts.
 */
/**
 * 2026-12-14: collecting for the feed is switched off. While this is false nothing is collected or saved: the
 * refresh (route and script) and the editor's add script stop here, and a visit chooses nothing.
 */
export const FEED_COLLECTION_ON = false;
export function assertFeedCollectionOn() {
  if (!FEED_COLLECTION_ON) throw new Error("Career feed collection is switched off (FEED_COLLECTION_ON in src/lib/career/feed/refresh.ts).");
}

/** The feed tables are not in the generated Database type. */
export const feedDb = (admin: TalentAdminClient) => admin as unknown as SupabaseClient;

/** Reads every row of a query, a thousand at a time: one request returns at most that many. The query must be ordered. */
export async function readFeedRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, max = 6000) {
  const rows: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length < 1000) break;
  }
  return rows;
}

export const FEED_COLLECTORS = ["dev_event", "luma", "devpost", "market"] as const;
export type FeedCollector = (typeof FEED_COLLECTORS)[number];

const seoulWeekday = (now: Date) => new Date(now.getTime() + 9 * 3_600_000).getUTCDay();

export function collectorsDue(now: Date): FeedCollector[] {
  const day = seoulWeekday(now);
  return FEED_COLLECTORS.filter(key => key !== "market" || day === 1);
}

const row = (draft: FeedDraft, now: Date) => ({
  kind: draft.kind,
  source: draft.source,
  source_key: draft.sourceKey,
  url: draft.url,
  title: draft.title,
  body: draft.body,
  image_url: draft.imageUrl ?? null,
  company_workspace_id: draft.companyWorkspaceId ?? null,
  countries: draft.countries?.length ? draft.countries : null,
  location: draft.location ?? null,
  starts_at: draft.startsAt ?? null,
  ends_at: draft.endsAt ?? null,
  deadline: draft.deadline ?? null,
  published_at: draft.publishedAt ?? null,
  expires_at: draft.expiresAt,
  facts: draft.facts ?? {},
  localized: draft.localized ?? {},
  updated_at: now.toISOString(),
});

/** The same page from two collectors is one item: the first collector's is kept. */
export function mergeDrafts(groups: FeedDraft[][]) {
  const byKey = new Map<string, FeedDraft>(), byUrl = new Set<string>();
  for (const draft of groups.flat()) {
    const key = `${draft.source}\n${draft.sourceKey}`, url = draft.url ? feedUrlKey(draft.url) : null;
    if (byKey.has(key) || (url && byUrl.has(url))) continue;
    byKey.set(key, draft);
    if (url) byUrl.add(url);
  }
  return [...byKey.values()];
}

export async function saveFeedDrafts(admin: TalentAdminClient, drafts: FeedDraft[], now: Date) {
  assertFeedCollectionOn();
  for (let start = 0; start < drafts.length; start += 200) {
    const { error } = await feedDb(admin).from("career_feed_items")
      .upsert(drafts.slice(start, start + 200).map(draft => row(draft, now)), { onConflict: "source,source_key" });
    if (error) throw new Error(error.message);
  }
}

export async function refreshCareerFeed(args: {
  admin: TalentAdminClient;
  now?: Date;
  /** Collect and report without saving. The list as saved so far is still read when it exists. */
  dryRun?: boolean;
  /** Run these collectors whatever the day; the day's own when absent. */
  only?: FeedCollector[];
}) {
  assertFeedCollectionOn();
  const now = args.now ?? new Date();
  const due = new Set<FeedCollector>(args.only?.length ? args.only : collectorsDue(now));
  const report: Record<string, unknown> = {};
  const groups: Partial<Record<FeedCollector, FeedDraft[]>> = {};
  const run = async (key: FeedCollector, collect: () => Promise<{ drafts: FeedDraft[]; report: Record<string, unknown> }>) => {
    if (!due.has(key)) return;
    const started = Date.now();
    try {
      const result = await collect();
      groups[key] = result.drafts;
      report[key] = { ...result.report, items: result.drafts.length, seconds: Math.round((Date.now() - started) / 100) / 10 };
    } catch (error) {
      report[key] = { error: error instanceof Error ? error.message : String(error) };
    }
  };
  // Organizers whose events are already on the list: their calendars are read again.
  const saved = await feedDb(args.admin).from("career_feed_items")
    .select("facts").eq("source", "luma").contains("countries", ["KR"]).gt("expires_at", now.toISOString()).limit(1000)
    .then(result => (result.error ? [] : result.data ?? []) as { facts: Record<string, unknown> | null }[], () => []);
  const knownCalendarIds = [...new Set(saved
    .map(item => item.facts?.calendarId).filter((id): id is string => typeof id === "string"))];

  await run("dev_event", () => collectDevEvent({ now }));
  await Promise.all([
    run("luma", () => collectLuma({ now, knownCalendarIds, linkedSlugs: lumaSlugs(groups.dev_event ?? []) })),
    run("devpost", () => collectDevpost({ now })),
    run("market", () => collectMarketNumbers({ admin: args.admin, now })),
  ]);
  // Luma first: an event another list links to keeps Luma's fuller record.
  const drafts = mergeDrafts([groups.luma ?? [], ...FEED_COLLECTORS.filter(key => key !== "luma").map(key => groups[key] ?? [])]);
  if (!args.dryRun) await saveFeedDrafts(args.admin, drafts, now);
  return { ran: [...due], saved: args.dryRun ? 0 : drafts.length, collected: drafts.length, report, drafts };
}
