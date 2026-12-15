import { z } from "zod";
import { resolveCompanyNames } from "@/lib/career/matching/companyNames";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { daysFrom, FEED_KINDS, feedUrlKey, iso, type FeedDraft, type FeedKind } from "../types";

/**
 * Items the feed's editor found. The editor is a scheduled Claude run (docs/career-feed-editor-ko.md): it searches
 * the web and reads the newsletters that arrive by mail, decides what is worth an item and writes it in both
 * languages. It runs for the shared list, never for one person. What is worth an item and how it reads is the
 * editor's judgment; this file only keeps the boundaries of saving: an item has a kind, a title in each language
 * and a page to open, its dates are dates, what is already over is not saved, and a company is linked only when
 * exactly one company in Harper's directory has that name.
 */
const text = z.string().trim().min(1);
const optionalText = z.string().trim().nullish().transform(value => value || null);

export const foundItemSchema = z.object({
  kind: z.enum(FEED_KINDS),
  title_ko: text,
  body_ko: optionalText,
  title_en: text,
  body_en: optionalText,
  /** The page a reader opens: the event's or program's own page, the announcement, the article. */
  url: z.string().trim().regex(/^https?:\/\/\S+$/i),
  /** How it was found: "web", or a newsletter's slug ("startup-weekly"). */
  via: z.string().trim().regex(/^[a-z0-9-]+$/).default("web"),
  /** The newsletter issue it came from (the mail's message id), so an issue is read once. */
  issue: optionalText,
  company: optionalText,
  countries: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)).nullish(),
  /** Where people meet; absent for something online or with no place. */
  location: optionalText,
  host: optionalText,
  /** "YYYY-MM-DD" or "YYYY-MM-DD HH:mm", in Korean time when the item's only country is KR, UTC otherwise. */
  starts_at: optionalText,
  ends_at: optionalText,
  deadline: optionalText,
  /** The day it was announced or published. */
  date: optionalText,
  audience: optionalText,
});
export type FoundItem = z.input<typeof foundItemSchema>;

/** A date as written, read in the item's own time zone: Korea's for Korean items, UTC otherwise. Undefined when it is not a date. */
function when(value: string | null, korea: boolean, endOfDay = false) {
  if (!value) return null;
  const day = value.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/);
  return (day ? iso(`${day[1]}T${day[2] ?? (endOfDay ? "23:59" : "00:00")}:00${korea ? "+09:00" : "Z"}`) : iso(value)) ?? undefined;
}

/** How long an item with no date of its own stays on the list. */
export const KEEP_DAYS: Record<FeedKind, number> = { meet: 30, apply: 30, company: 14, hiring: 21, market: 10, policy: 30 };

export type FoundResult = { drafts: FeedDraft[]; dropped: { title: string; why: string }[] };

/** Turn what the editor wrote into items to save. Whatever cannot be saved is returned with the reason. */
export async function draftsFromFound(args: { admin: TalentAdminClient; items: unknown[]; now: Date }): Promise<FoundResult> {
  const dropped: FoundResult["dropped"] = [];
  const parsed = args.items.flatMap((raw, index) => {
    const result = foundItemSchema.safeParse(raw);
    if (result.success) return [result.data];
    const title = typeof (raw as { title_ko?: unknown })?.title_ko === "string" ? (raw as { title_ko: string }).title_ko : `#${index + 1}`;
    dropped.push({ title, why: result.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ") });
    return [];
  });
  const names = [...new Set(parsed.map(item => item.company).filter((name): name is string => Boolean(name)))];
  const resolved = names.length ? await resolveCompanyNames(args.admin, names) : [];
  const workspaceOf = new Map(resolved.filter(entry => !entry.partial && entry.matches.length === 1)
    .map(entry => [entry.query, entry.matches[0].companyWorkspaceId]));

  const drafts = parsed.flatMap((item): FeedDraft[] => {
    const countries = item.countries?.length ? [...new Set(item.countries)] : null;
    const korea = countries?.length === 1 && countries[0] === "KR";
    const startsAt = when(item.starts_at, korea), endsAt = when(item.ends_at, korea, true), deadline = when(item.deadline, korea, true);
    const published = when(item.date, korea);
    if ([startsAt, endsAt, deadline, published].includes(undefined)) {
      dropped.push({ title: item.title_ko, why: "a date is not written as YYYY-MM-DD or YYYY-MM-DD HH:mm" });
      return [];
    }
    const publishedAt = published ?? args.now.toISOString();
    const last = deadline ?? endsAt ?? startsAt ?? null;
    const expiresAt = last ?? daysFrom(new Date(publishedAt), KEEP_DAYS[item.kind]);
    if (Date.parse(expiresAt) <= args.now.getTime()) {
      dropped.push({ title: item.title_ko, why: last ? "its date has passed" : `published more than ${KEEP_DAYS[item.kind]} days ago` });
      return [];
    }
    const dated = item.kind === "meet" || item.kind === "apply";
    return [{
      kind: item.kind,
      source: `editor:${item.via}`,
      sourceKey: feedUrlKey(item.url),
      url: item.url,
      title: item.title_ko,
      body: item.body_ko,
      companyWorkspaceId: item.company ? workspaceOf.get(item.company) ?? null : null,
      countries,
      location: item.location,
      startsAt: startsAt ?? null,
      endsAt: endsAt ?? null,
      deadline: deadline ?? null,
      publishedAt,
      expiresAt,
      facts: {
        company: item.company, host: item.host, audience: item.audience, issue: item.issue,
        ...(dated ? { online: !item.location } : {}),
      },
      localized: { en: { title: item.title_en, body: item.body_en ?? "" } },
    }];
  });
  return { drafts, dropped };
}
