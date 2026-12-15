import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { FEED_PICK_EVERY_HOURS } from "./pick";
import { feedDb } from "./refresh";
import type { CareerFeedEntry, FeedKind, FeedReaction } from "./types";

type PickRow = {
  id: string; reason: string | null; status: string; picked_at: string;
  item: {
    id: string; kind: FeedKind; source: string; title: string; body: string | null; url: string | null; image_url: string | null;
    location: string | null; starts_at: string | null; ends_at: string | null; deadline: string | null; published_at: string | null;
    expires_at: string; facts: Record<string, any> | null; localized: Record<string, { title?: string; body?: string }> | null;
    company: { company_name: string | null; published_name: string | null; logo_url: string | null } | null;
  } | null;
};
const REASONS = new Set(["liked", "saved", "applied", "followed"]);
/** The feed shows this many of a person's items at most; older ones leave as newer ones come. */
const FEED_SHOWN = 80;

const dated = (entry: CareerFeedEntry) => Date.parse(entry.deadline ?? entry.startsAt ?? "") || Infinity;

/**
 * The order of the feed: what the person has not seen first, then the day it was chosen, and within a day what
 * has a date coming soonest. Items past their date have already left the list.
 */
export function sortCareerFeed(entries: CareerFeedEntry[]) {
  return [...entries].sort((a, b) =>
    Number(b.status === "new") - Number(a.status === "new") ||
    b.pickedAt.slice(0, 10).localeCompare(a.pickedAt.slice(0, 10)) ||
    dated(a) - dated(b) || a.id.localeCompare(b.id));
}

export async function listCareerFeed(args: { admin: TalentAdminClient; userId: string; locale?: "ko" | "en"; now?: Date }) {
  const now = args.now ?? new Date();
  const db = feedDb(args.admin);
  const [picks, visit] = await Promise.all([
    db.from("career_feed_picks")
      .select("id,reason,status,picked_at,item:career_feed_items(id,kind,source,title,body,url,image_url,location,starts_at,ends_at,deadline,published_at,expires_at,facts,localized,company:company_workspace(company_name,published_name,logo_url))")
      .eq("user_id", args.userId).neq("status", "dismissed").order("picked_at", { ascending: false }).limit(200),
    db.from("career_feed_visits").select("picked_at").eq("user_id", args.userId).maybeSingle(),
  ]);
  if (picks.error) throw new Error(picks.error.message);
  if (visit.error) throw new Error(visit.error.message);
  const one = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] ?? null : value;
  const entries = ((picks.data ?? []) as unknown as PickRow[]).flatMap((row): CareerFeedEntry[] => {
    const item = one(row.item);
    if (!item || Date.parse(item.expires_at) <= now.getTime()) return [];
    const own = args.locale && args.locale !== "ko" ? item.localized?.[args.locale] : null;
    const company = one(item.company), facts = item.facts ?? {};
    return [{
      id: row.id,
      itemId: item.id,
      kind: item.kind,
      title: own?.title?.trim() || item.title,
      body: own?.body?.trim() || item.body,
      url: item.url,
      imageUrl: item.image_url ?? company?.logo_url ?? null,
      source: item.source,
      host: typeof facts.host === "string" && facts.host.trim() ? facts.host.trim() : null,
      location: item.location,
      online: facts.online === true,
      startsAt: item.starts_at,
      endsAt: item.ends_at,
      deadline: item.deadline,
      publishedAt: item.published_at,
      company: company ? { name: company.published_name?.trim() || company.company_name?.trim() || "", logoUrl: company.logo_url } : null,
      reason: row.reason && REASONS.has(row.reason) ? row.reason as CareerFeedEntry["reason"] : null,
      status: row.status === "seen" || row.status === "opened" ? row.status : "new",
      pickedAt: row.picked_at,
    }];
  });
  const last = visit.data?.picked_at ? Date.parse(visit.data.picked_at) : 0;
  return {
    items: sortCareerFeed(entries).slice(0, FEED_SHOWN),
    due: !(last > now.getTime() - FEED_PICK_EVERY_HOURS * 3_600_000),
  };
}

const NEXT: Record<FeedReaction, string[]> = { seen: ["new"], opened: ["new", "seen"], dismissed: ["new", "seen", "opened"] };

/** The person's own reaction: seen, opened or removed. A reaction that would step back changes nothing. */
export async function reactToCareerFeed(args: { admin: TalentAdminClient; userId: string; id: string; reaction: FeedReaction; now?: Date }) {
  const { data, error } = await feedDb(args.admin).from("career_feed_picks")
    .update({ status: args.reaction, status_at: (args.now ?? new Date()).toISOString() })
    .eq("id", args.id).eq("user_id", args.userId).in("status", NEXT[args.reaction]).select("id");
  if (error) throw new Error(error.message);
  return { changed: Boolean(data?.length) };
}
