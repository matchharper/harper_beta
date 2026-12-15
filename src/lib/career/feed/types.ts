import { z } from "zod";

/**
 * Career feed: things worth knowing for a person's career that are not a posting or a company to apply to.
 * One shared list (career_feed_items) is refreshed once a day by the system; what one person sees is chosen
 * from it when they open the feed (pick.ts). Nothing in the list is written for one person.
 *
 * - meet: somewhere to go and meet people (meetup, conference, hiring session, tech talk).
 * - apply: something to sign up for before a deadline (fellowship, hackathon, contest, program, cohort).
 * - company: what a company is doing (funding, a new office or market, a new leader, headcount, a restructuring).
 * - hiring: hiring at scale (an open recruitment season, a team being built, many postings at once), not one posting.
 * - market: numbers about a field (new postings, pay, who hires the most).
 * - policy: rules that change who can work where and on what terms (visas, sponsorship, stock option tax).
 */
export const FEED_KINDS = ["meet", "apply", "company", "hiring", "market", "policy"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];

export type FeedText = { title: string; body: string };

/** One item as a collector found it, before it is saved. */
export type FeedDraft = {
  kind: FeedKind;
  /** The collector, and that collector's own id for the item: collecting it again updates the same row. */
  source: string;
  sourceKey: string;
  url: string | null;
  title: string;
  body: string | null;
  imageUrl?: string | null;
  companyWorkspaceId?: string | null;
  /** ISO country codes the item matters in; null when it is not tied to a place (online, worldwide). */
  countries?: string[] | null;
  location?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  deadline?: string | null;
  publishedAt?: string | null;
  expiresAt: string;
  /** What the source said, read when choosing who sees the item. */
  facts?: Record<string, unknown>;
  /** The item's own text in each language it was written in; an item titled by its source has none. */
  localized?: Partial<Record<"ko" | "en", FeedText>>;
};

export const FEED_REACTIONS = ["seen", "opened", "dismissed"] as const;
export type FeedReaction = (typeof FEED_REACTIONS)[number];

/** One item on a person's feed. */
export const careerFeedEntrySchema = z.object({
  id: z.string(),
  itemId: z.string(),
  kind: z.enum(FEED_KINDS),
  title: z.string(),
  body: z.string().nullable(),
  url: z.string().nullable(),
  imageUrl: z.string().nullable(),
  source: z.string(),
  host: z.string().nullable(),
  location: z.string().nullable(),
  online: z.boolean(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  deadline: z.string().nullable(),
  publishedAt: z.string().nullable(),
  company: z.object({ name: z.string(), logoUrl: z.string().nullable() }).nullable(),
  /** Why this person sees it, when it is a fact about them: liked, saved, applied, followed. */
  reason: z.enum(["liked", "saved", "applied", "followed"]).nullable(),
  status: z.enum(["new", "seen", "opened"]),
  pickedAt: z.string(),
});
export type CareerFeedEntry = z.infer<typeof careerFeedEntrySchema>;

export const careerFeedResponseSchema = z.object({
  items: careerFeedEntrySchema.array(),
  /** True when today's choice has not been made yet: the screen asks for it and adds what comes back. */
  due: z.boolean(),
});

const DAY_MS = 86_400_000;
export const daysFrom = (now: Date, days: number) => new Date(now.getTime() + days * DAY_MS).toISOString();
export const iso = (value: unknown) => {
  const time = typeof value === "string" || value instanceof Date ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
/** An item's link without tracking parts, so the same page from two sources is one item. */
export const feedUrlKey = (url: string) => {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) if (/^(utm_|ref$|refer$|fbclid|gclid)/i.test(key)) parsed.searchParams.delete(key);
    const host = parsed.hostname.replace(/^www\./, "").replace(/^lu\.ma$/, "luma.com");
    return `${host}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
};
