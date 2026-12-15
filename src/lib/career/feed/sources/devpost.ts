import { type FeedDraft } from "../types";

/**
 * Devpost's public hackathon list (devpost.com/hackathons), read as JSON without a key or a model. Only the ones
 * held online are kept: anyone can enter those, and the ones tied to a campus are open to that campus.
 */
const API = "https://devpost.com/api/hackathons";
const PAGES = 12;

type DevpostRow = {
  id?: number; title?: string; url?: string; open_state?: string; submission_period_dates?: string;
  displayed_location?: { location?: string } | null; themes?: { name?: string }[] | null;
  prize_amount?: string | null; registrations_count?: number | null; organization_name?: string | null; thumbnail_url?: string | null;
};

/** "Nov 03 - Dec 20, 2026" or "Dec 14, 2026": the last day, to its end (UTC). */
function lastDay(period: string) {
  const year = period.match(/(\d{4})\s*$/)?.[1];
  const last = period.split(" - ").pop()?.trim() ?? "";
  const value = new Date(`${/\d{4}/.test(last) ? last : `${last}, ${year}`} 23:59:00 UTC`);
  return Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

export async function collectDevpost(args: { now: Date; fetchJson?: (url: string) => Promise<any> }) {
  const read = args.fetchJson ?? (async (url: string) => {
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Devpost answered ${response.status}`);
    return response.json();
  });
  const drafts: FeedDraft[] = [];
  let listed = 0;
  for (let page = 1; page <= PAGES; page += 1) {
    const data = await read(`${API}?status[]=upcoming&status[]=open&order_by=deadline&page=${page}`);
    const rows = (data?.hackathons ?? []) as DevpostRow[];
    listed += rows.length;
    for (const row of rows) {
      const deadline = lastDay(row.submission_period_dates ?? "");
      if (!row.id || !row.title?.trim() || !row.url || !deadline || Date.parse(deadline) < args.now.getTime()) continue;
      if (row.displayed_location?.location?.trim().toLowerCase() !== "online") continue;
      drafts.push({
        kind: "apply",
        source: "devpost",
        sourceKey: String(row.id),
        url: row.url,
        title: row.title.trim(),
        body: null,
        imageUrl: row.thumbnail_url ? row.thumbnail_url.replace(/^\/\//, "https://") : null,
        countries: null,
        deadline,
        expiresAt: deadline,
        facts: {
          online: true,
          host: row.organization_name ?? null,
          tags: ["hackathon", ...(row.themes ?? []).map(theme => theme.name).filter(Boolean)],
          prize: row.prize_amount ? row.prize_amount.replace(/<[^>]+>/g, "").trim() : null,
          registrations: row.registrations_count ?? null,
          language: "en",
        },
      });
    }
    if (rows.length < 9) break;
  }
  return { drafts, report: { listed, online: drafts.length } };
}
