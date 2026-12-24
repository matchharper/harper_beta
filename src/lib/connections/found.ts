/**
 * Paid work found outside Harper that is not a full-time job: contract, freelance, part-time and advisory work. With
 * FOUND_NUMBERS.addressedAnyKind on, also full-time, internship and unstated posts that Harper can write to. Behind
 * them, a few posts that look for a co-founder, a teammate or a coffee chat (FOUND_NUMBERS.withoutPayShare).
 *
 * The collector (repo data_sc, `opportunities/`) reads boards and feeds and keeps each post as one row of
 * `found_posts`, with what the post itself says: who posted it, what it pays, when and where, how to respond.
 * Here a person's Harper reads those rows as files under `found/`, closest to the person first, and decides which
 * are worth their time (docs/found-work-ko.md). Nothing in this file calls a model: it reads, orders and words facts.
 *
 * What the code keeps, whatever the judgment: only open posts that can be shown (`member_view`), not one whose time
 * has passed, not one from a company the person blocked or works at, not a posting they were already recommended as a
 * role, and never the poster's contact (the collector keeps contacts in a table this file does not read).
 */
import { sqlLiteral } from "@/lib/sqlLiteral";
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { FOUND_ABILITY, abilityProfile, abilityRows, ableTo, asksAnything, asksLine, asksOf, leftOut, type AbilityProfile, type FoundAsks } from "./foundAbility";
import { POSTER_NUMBERS, posterStandings, shownFolder } from "./foundPosters";
import { guestIdOf, guestMails, type GuestMail } from "./guests";
import { readPersonCards, type PersonCard } from "./people";
import { cardSearchText, cardVectors, textHash, textVector, wordScores } from "./peopleSearch";
import { StoreConflict, type ConnectionStore } from "./types";

type Row = Record<string, any>;

/** The collector's table. Its draft is docs/opportunity-collection-tables-draft-ko.md; the name is not final. */
export const FOUND_TABLE = "found_posts";

/** First values, set by Claude on 2026-12-23 and not confirmed by anyone. */
export const FOUND_NUMBERS = {
  /** A fill of the page starts from this many, a default run from `weighedByDefault`. */
  weighedPerFill: 8,
  weighedByDefault: 5,
  /** `list found/` shows this many. */
  listed: 20,
  /** One poster fills at most this many of the places, as postings are shown one per company (recommendation doc 2.22). */
  perPoster: 1,
  /**
   * While other sources have something to show, one source (one job board) fills at most this share of the places, and
   * never fewer than `perSource`. With the closest first alone, 65% of the places went to one board's AI evaluation
   * work and 11 of 24 invented people were shown five posts from that one board (measured 2026-12-24, real embeddings).
   */
  perSource: 2,
  sourceShare: 0.25,
  /**
   * A search over what people wrote is not one board: posts by the companies' own people that Harper can write to are
   * not held to the share above, and neither are posts by a search firm that name the company they are for. Accounts that
   * pass postings on, and search firms whose company was not read, count together (`forOthersShare`), whatever source they came by. Of the posts with an address gathered from LinkedIn on 2026-12-24, 729 of 841 were by search
   * firms and 82 by the companies' own people. Off: every source is held to its share, as until then.
   */
  ownPeopleFree: true as boolean,
  /**
   * Posts by accounts that pass postings on, and by search firms for which it was not read whether they name the company:
   * together never more than this share of what is handed over at once, even when nothing else is left to show (Shaun
   * 2026-12-24 18:18: collect them, show fewer). A post that hides who is hiring behind a search firm (extra.middleman)
   * comes only into places nothing else fills, last, and is held to this share too (Shaun 2026-12-24 21:26: what cannot be
   * reached without going through the headhunter is to be avoided). A search firm that names the company is like any other post.
   */
  forOthersShare: 0.25,
  /**
   * The first two weeks after launch use only ways that surely reach the other side, an address in the post first
   * (meeting of 2026-12-24). So in what Harper is handed without asking, posts that give an address come before the
   * rest. An address the collector found elsewhere (the post gives none) also counts as a way Harper can write
   * (Shaun, 2026-12-24 13:26); it comes after the posts that give one, and the run is told which kind it has, because
   * it has not been shown to reach anyone yet. Both are switches.
   */
  addressFirst: true,
  foundAddressCounts: true,
  /**
   * 0: `addressFirst` puts every post with an address before the rest, however far it is from the person. Above 0: such a
   * post stands only this much closer, and a post they answer where it was written comes in when it is closer than that.
   * Measured 2026-12-25 with 24 invented people in Korea, ten posts each, all posts gathered so far, a model judging the
   * fit, `ownWordsAnyKind` on: posts that suit 1.08 a person at 0 and 1.50 at 0.08; people with one or more 14 and 16;
   * people with one or more that Harper can write to 14 and 14. For 40 in other countries 1.07 and 1.45, 26 and 31, 25 and
   * 24. 0 until Shaun decides.
   */
  addressLead: 0 as number,
  /**
   * Whether a post Harper can write to (an address in the post, or one found for it) is weighed whatever its kind:
   * full-time and internship posts, and those whose kind nobody could read. Off: they stay out, as until 2026-12-24.
   * Of 2,303 posts looking for someone gathered from LinkedIn that day, 229 were of the kinds below; most of the rest
   * said no kind. They reach the person no other way: the posting search does not read them. On since Shaun decided (2026-12-24 19:23).
   */
  addressedAnyKind: true as boolean,
  /**
   * Whether a post the hiring side wrote itself (extra.poster_role founder or employee) is weighed whatever its kind even
   * when no address is known for it: the person reads it where it was posted. `addressFirst` keeps it after every post
   * Harper can write to. Of the 991 posts hirers wrote themselves on 2026-12-24 (collector's model), 392 are left out
   * while this is off; of those a member in Korea can take, 54 of 97. With `addressLead` at 0 turning it on changes little: posts with an address
   * already fill the places (posts that suit 1.04 a person off, 1.08 on). Off until Shaun decides.
   */
  ownWordsAnyKind: false as boolean,
  /**
   * A post someone wrote (a search found it) gets old in a way a listing on its board does not: at 30 days it stands
   * this much further from the person than one written today, and in between by its age. Only the order changes. The
   * collector closes such posts after 30 days. First value, set by Claude on 2026-12-24, not measured.
   */
  ageWeight: 0.05,
  /**
   * Posts that look for a co-founder, a teammate or a coffee chat, and any post that says it pays nothing fixed (unpaid, a
   * share, commission only): kept because they can be worth it to someone (Shaun, 2026-12-24 20:13), behind the paid ones.
   * Of what is handed over at once, never more than this share (one in five; none when fewer than five are taken), after
   * the paid ones, and in a full list only in place of a last one that is further from the person. 0: they are not read
   * at all unless their kind is asked for.
   */
  withoutPayShare: 0.2 as number,
  /**
   * A post whose text gives no hint of which countries it is open to (extra.who "unclear", read by the collector's model)
   * is ordered as if it stood this much further, and is handed over after those that say. Of 1,026 posts in English for work
   * that is not full-time read on 2026-12-24, 689 took people of certain countries only, 114 anyone, and 223 gave no hint. Not measured.
   */
  unclearWeight: 0.05,
  /** When a category's text is given, how much it counts beside the person's own card. */
  aboutShare: 0.5,
} as const;

/** The kinds of work that are taken on beside a job. Internships and full-time postings come through the posting search. */
export const BESIDE_JOB_KINDS = ["contract", "part_time", "freelance", "advisory"] as const;
/** Not work that is paid for but people to build or talk with: read under FOUND_NUMBERS.withoutPayShare. */
export const TOGETHER_KINDS = ["cofounder", "team", "coffee_chat"] as const;
/** Kinds weighed too when Harper can write to the post (FOUND_NUMBERS.addressedAnyKind); so is a post with no kind. */
const ADDRESSED_KINDS = ["full_time", "internship"] as const;
export type PosterRole = "founder" | "employee" | "search_firm" | "relay";
const POSTER_ROLES: Record<PosterRole, string> = {
  founder: "someone who runs the company", employee: "someone at the company, or its own page",
  search_firm: "a search firm, for a client", relay: "an account that passes on other companies' postings",
};
/** What the collector lets a person see: Harper can carry their interest, or they apply where it was posted. */
const SHOWN_VIEWS = ["interest", "apply_link"] as const;

/**
 * `basis`: "stated" the post itself gives the amount; "estimated" the site that listed the post estimated it;
 * "listed" a listing site gives it and nobody checked it against the post (a platform-wide range, or no source given).
 */
export type FoundPay = {
  min: number | null; max: number | null; currency: string | null; period: string | null; text: string | null; basis: "stated" | "estimated" | "listed";
  /** Whether it pays, as the collector read it (extra.pay_status). Absent on rows from before it was kept. */
  status?: PayStatus;
  /** The post's own words on pay (extra.pay_status_why), when the collector kept some. */
  words?: string | null;
};
/** stated: an amount is written; paid: paid work without the amount; commission: nothing fixed; share: equity or revenue; unpaid: it says so; unknown: it says nothing. */
const PAY_STATUSES = ["stated", "paid", "commission", "share", "unpaid", "unknown"] as const;
export type PayStatus = (typeof PAY_STATUSES)[number];

export type FoundWork = {
  id: string;
  /** The file's name without .md: the first twelve hex digits of the id. */
  name: string;
  title: string;
  kind: string | null;
  poster: string | null;
  posterType: string | null;
  /**
   * Who wrote it, as the collector's model read it (extra.poster_role): someone who runs the company, someone who works
   * there or its own page, a search firm, or an account that passes on others' postings. Null when it could not be told.
   */
  posterRole: PosterRole | null;
  /** The company that is hiring, when the post names one (extra.classify.employer_name). */
  employer?: string | null;
  /** The post says who is hiring (true) or keeps it back (false), as the collector's model read it. Absent when it was not read. */
  employerNamed?: boolean;
  /** Written for a company the post does not name: it cannot be answered without going through whoever wrote it (extra.middleman). */
  middleman?: boolean;
  /** The profile a post was written from, when no company is given for it. Only tells one writer's posts from another's; it is never written into what Harper reads. */
  writtenFrom: string | null;
  summary: string | null;
  /** Null: no amount, and the collector did not note whether it pays. */
  pay: FoundPay | null;
  place: string | null;
  workMode: string | null;
  /** ISO codes of the countries it is open to; empty with `worldwide` true is anywhere, empty with null is not stated. */
  countries: string[];
  worldwide: boolean | null;
  /** The countries, or anywhere, were read out of the post's text by the collector's model rather than given by the board. */
  openRead?: boolean;
  /** Nothing in the post hints at where it is open (extra.who). Such posts come after those that say. */
  openUnclear?: boolean;
  hoursPerWeek: number | null;
  /** Hours as the board writes them when it gives a range ("10 - 20 hrs a week"): a range is not cut down to one number. */
  hoursText?: string | null;
  timeSlots: string[];
  duration: string | null;
  deadline: string | null;
  openEnded: boolean | null;
  postedAt: string | null;
  respond: (typeof SHOWN_VIEWS)[number];
  /** There is an address Harper can write to: one the post itself gives, or one found elsewhere for whoever posted it. */
  address: boolean;
  /** Which of the two. Only an address in the post is certain to reach whoever posted it. */
  addressFrom: "post" | "elsewhere" | null;
  /** A post on a social network or a community that gives no address: it is answered where it was written (a reply or a message). */
  replyThere: boolean;
  /** The board it has to be applied on, when there is one. */
  platform: string | null;
  link: string;
  language: string | null;
  must: string[];
  nice: string[];
  /** What it asks of whoever takes it beyond where it is open (foundAbility.ts). Absent: read before those were kept. */
  asks?: FoundAsks;
  /** Where the collector read it. */
  source: string;
  /** False: the collector kept a summary and the link only, not the post's text. */
  bodyKept: boolean;
  roleId: string | null;
  /** How close it is to the person (about 0 to 1). Absent when it was read by name. */
  closeness?: number;
};

export const foundPath = (name: string) => `found/${name}.md`;
export const foundName = (id: string) => id.replace(/-/g, "").slice(0, 12).toLowerCase();
/** `found/<name>.md`, with or without the folder and the ending, as the name alone. Null when it is not one. */
export function foundNameOf(written: unknown): string | null {
  const match = typeof written === "string" ? /^\/?(?:found\/)?([\da-f]{12})(?:\.md)?$/i.exec(written.trim()) : null;
  return match ? match[1].toLowerCase() : null;
}
export const isFoundPath = (value: unknown) => typeof value === "string" && /^\/?found\/[^/]+$/.test(value.trim());

/** The ids a name can stand for: a uuid begins with eight digits, a dash and four more. */
function idRange(name: string): [string, string] {
  const head = `${name.slice(0, 8)}-${name.slice(8, 12)}`;
  return [`${head}-0000-0000-000000000000`, `${head}-ffff-ffff-ffffffffffff`];
}

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())) : [];
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const number = (value: unknown) => value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
const json = (value: unknown): any => {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return null; }
};

const COLUMNS = [
  "id", "title", "kind", "poster_type", "poster_name", "summary", "pay", "pay_min", "pay_max", "pay_currency", "pay_period",
  "location_text", "work_mode", "country_code", "countries", "worldwide", "hours_per_week", "time_slots", "duration_text",
  "deadline", "deadline_open_ended", "posted_at", "member_view", "contact_route", "platform", "apply_url", "source_url", "canonical_url",
  "language", "requirements", "role_id", "source", "author_profile_url", "extra",
] as const;

function fromRow(row: Row): FoundWork | null {
  const id = text(row.id), title = text(row.title);
  const link = text(row.apply_url) ?? text(row.canonical_url) ?? text(row.source_url);
  if (!id || !title || !link || !(SHOWN_VIEWS as readonly string[]).includes(row.member_view)) return null;
  const stated = json(row.pay) ?? {}, requirements = json(row.requirements) ?? {}, extra = json(row.extra) ?? {};
  const classified = extra.classify && typeof extra.classify === "object" ? extra.classify as Record<string, unknown> : {};
  const min = number(row.pay_min), max = number(row.pay_max);
  const countries = strings(json(row.countries)).map(code => code.toUpperCase());
  const country = text(row.country_code)?.toUpperCase();
  const route = text(row.contact_route);
  const status = (PAY_STATUSES as readonly string[]).includes(extra.pay_status) ? extra.pay_status as PayStatus : undefined;
  // What the collector noted beside the status: "text:" and "model:" are followed by words of the post worth reading out; "word:" by the piece a rule matched, often cut mid-word.
  const words = /^(?:text|model):(.+)$/.exec(String(extra.pay_status_why ?? ""))?.[1].trim() || null;
  const worldwide = typeof row.worldwide === "boolean" ? row.worldwide : null;
  // An address found elsewhere is kept by the collector but, while it does not count, the post is shown as one to read where it was posted.
  const respond = row.member_view === "interest" && route === "found_email" && !FOUND_NUMBERS.foundAddressCounts ? "apply_link" : row.member_view;
  return {
    id, name: foundName(id), title,
    kind: text(row.kind), poster: text(row.poster_name), posterType: text(row.poster_type), summary: text(row.summary),
    posterRole: Object.hasOwn(POSTER_ROLES, String(extra.poster_role)) ? extra.poster_role : null,
    ...(classified.employer === "named" || classified.employer === "hidden" ? { employerNamed: classified.employer === "named", employer: text(classified.employer_name) } : {}),
    ...(extra.middleman === true ? { middleman: true } : {}),
    writtenFrom: text(row.poster_name) ? null : text(row.author_profile_url)?.toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, "") ?? null,
    pay: min === null && max === null && !status ? null : {
      min, max, currency: text(row.pay_currency), period: text(row.pay_period), text: text(stated.text),
      basis: stated.estimated === true ? "estimated" : extra.pay_from_aggregator === true && extra.pay_source !== "listing" ? "listed" : "stated",
      ...(status ? { status, words } : {}),
    },
    place: text(row.location_text), workMode: text(row.work_mode),
    countries: countries.length ? countries : country ? [country] : [],
    worldwide,
    ...(extra.country_basis === "model" ? { openRead: true } : {}),
    ...(extra.who === "unclear" && !worldwide && !countries.length && !country ? { openUnclear: true } : {}),
    hoursPerWeek: number(row.hours_per_week), hoursText: text(extra.hours_text), timeSlots: strings(json(row.time_slots)), duration: text(row.duration_text),
    deadline: text(row.deadline), openEnded: typeof row.deadline_open_ended === "boolean" ? row.deadline_open_ended : null,
    postedAt: text(row.posted_at),
    respond, address: respond === "interest" && (route === "posted_email" || route === "found_email"),
    addressFrom: respond !== "interest" ? null : route === "posted_email" ? "post" : route === "found_email" ? "elsewhere" : null,
    replyThere: respond === "apply_link" && route === "comment_dm",
    platform: text(row.platform), link,
    language: text(row.language), must: strings(requirements.must), nice: strings(requirements.nice),
    asks: asksOf({ title, extra, must: strings(requirements.must) }),
    source: text(row.source) ?? "", bodyKept: extra.body_kept !== false, roleId: text(row.role_id),
    ...(number(row.closeness) === null ? {} : { closeness: Math.round(Number(row.closeness) * 100) / 100 }),
  };
}

const table = (admin: TalentAdminClient) => (admin as any).from(FOUND_TABLE);

export const FOUND_CONTACTS_TABLE = "found_post_contacts";

/**
 * The address for answering a post and where it is from, or null. Lists and files never carry it: it is read for one
 * post, once the person said they want it (career/harper/foundRuns.ts). An address the post itself gives comes first;
 * one the collector found elsewhere is read only when the post gives none and FOUND_NUMBERS.foundAddressCounts is on.
 */
export async function addressFor(admin: TalentAdminClient, item: Pick<FoundWork, "id" | "address">): Promise<{ address: string; from: "post" | "elsewhere" } | null> {
  if (!item.address) return null;
  const { data, error } = await (admin as any).from(FOUND_CONTACTS_TABLE).select("value,purpose,origin")
    .eq("post_id", item.id).eq("kind", "email").in("origin", ["in_post", "found"]).in("purpose", ["apply", "recruiting", "unknown"]).limit(10);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as Array<{ value?: unknown; purpose?: unknown; origin?: unknown }>)
    .filter(row => typeof row.value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.value.trim()));
  // An address given for applying comes before one given for questions about hiring.
  const first = (origin: string, purposes: readonly string[]) => purposes.flatMap(purpose => rows.filter(row => row.origin === origin && row.purpose === purpose))[0];
  const posted = first("in_post", ["apply", "recruiting"]);
  if (posted) return { address: String(posted.value).trim(), from: "post" };
  const found = FOUND_NUMBERS.foundAddressCounts ? first("found", ["apply", "recruiting", "unknown"]) : undefined;
  return found ? { address: String(found.value).trim(), from: "elsewhere" } : null;
}

/** The address the post itself gives, or null. */
export async function postedAddress(admin: TalentAdminClient, item: Pick<FoundWork, "id" | "address">): Promise<string | null> {
  const found = await addressFor(admin, item);
  return found?.from === "post" ? found.address : null;
}
const open = (query: any, now: Date) => query.eq("status", "open").eq("stage", "itemized").in("member_view", [...SHOWN_VIEWS])
  .or(`deadline.is.null,deadline.gte.${now.toISOString()}`);

/** One piece of found work by its file name, while it is open. */
export async function foundByName(admin: TalentAdminClient, written: unknown, now: Date = new Date()): Promise<FoundWork | null> {
  const name = foundNameOf(written);
  if (!name) return null;
  const [from, to] = idRange(name);
  const { data, error } = await open(table(admin).select(COLUMNS.join(",")).gte("id", from).lte("id", to), now).limit(2);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Row[]).flatMap(row => fromRow(row) ?? []).find(item => item.name === name) ?? null;
}

/** Several by name, in the order given; ones that closed since are left out. */
export async function foundByNames(admin: TalentAdminClient, names: readonly string[], now: Date = new Date()): Promise<FoundWork[]> {
  const found = await Promise.all([...new Set(names)].map(name => foundByName(admin, name, now)));
  return found.flatMap(item => item ?? []);
}

// --- reading the closest ones ----------------------------------------------------------------------------------------

/** A company or person's name as compared between a post and a profile: case, spacing and legal forms aside. */
export const posterKey = (name: string) => name.toLowerCase().replace(/\(주\)|주식회사|㈜|,? ?inc\.?$|,? ?ltd\.?$|,? ?llc\.?$/gi, "").replace(/[\s.,()·]+/g, "");

const vectorSql = (vector: ArrayLike<number>) => {
  const values = Array.from(vector);
  if (!values.length || values.length > 1536 || !values.every(Number.isFinite)) throw new Error("found work is compared by a vector of numbers");
  return `${sqlLiteral(`[${values.map(value => Number(value.toFixed(6))).join(",")}]`)}::public.halfvec(${values.length})`;
};
const uuid = (value: string) => {
  if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value)) throw new Error("not an id");
  return `${sqlLiteral(value.toLowerCase())}::uuid`;
};

/** Posts that have any of the words in their title, summary or poster, as the workspace's search matches lines. */
function wordsSql(words: readonly string[]): string {
  const any = words.map(word => word.trim()).filter(word => word.length >= 2).slice(0, 8).map(word => {
    const like = sqlLiteral(`%${word.replace(/[\\%_]/g, match => `\\${match}`)}%`);
    return `i.title ILIKE ${like} OR i.summary ILIKE ${like} OR i.poster_name ILIKE ${like}`;
  });
  return any.length ? `(${any.join(" OR ")})` : "";
}

export type FoundQuery = {
  personId: string;
  /** The person's card as numbers (peopleSearch.ts keeps 512). Without it the newest come first. */
  person?: ArrayLike<number> | null;
  /** A category's text as numbers of the same length, when one is being filled. */
  about?: ArrayLike<number> | null;
  /** The person's country when it is known. Without it nothing is left out for where it is. */
  country?: string | null;
  kinds?: readonly string[];
  /** File names already on their page or answered. */
  exclude?: readonly string[];
  /** A search Harper typed: results have at least one of the words in their title, summary or poster. */
  words?: readonly string[];
  /** FOUND_NUMBERS.addressedAnyKind unless given. */
  addressedAnyKind?: boolean;
  /** FOUND_NUMBERS.ownWordsAnyKind unless given. */
  ownWordsAnyKind?: boolean;
  /** How much closer a post Harper can write to stands. None unless given: a search Harper typed keeps the order of closeness. */
  addressLead?: number;
  limit: number;
};

/** What a post's age takes from its closeness in the order (FOUND_NUMBERS.ageWeight). The closeness that is read out stays as it is. */
const AGED = ` - CASE WHEN i.extra ->> 'found_by' IS NULL OR i.posted_at IS NULL THEN 0
    ELSE ${FOUND_NUMBERS.ageWeight} * LEAST(1, GREATEST(0, EXTRACT(EPOCH FROM (now() - i.posted_at)) / 2592000.0)) END`;

/** Posts that hide who is hiring stand after all others, so that the rows read are not used up by them. */
const HIDDEN_LAST = "CASE WHEN i.extra ->> 'middleman' = 'true' THEN 1 ELSE 0 END, ";

const UNCLEAR = ` - CASE WHEN i.extra ->> 'who' = 'unclear' THEN ${FOUND_NUMBERS.unclearWeight} ELSE 0 END`;

/**
 * The SQL that reads open found work for one person, closest first. The collector keeps a title's meaning as 1,536
 * numbers (the same as `role_search.embedding`); a person's card is kept as the first 512 of the same model, so the
 * first 512 of a title are compared with it. Run through `search_external_roles_v2`, whose search path is empty:
 * every name is written with its schema.
 */
export function foundSql(query: FoundQuery): string {
  const kinds = (query.kinds?.length ? query.kinds : [...BESIDE_JOB_KINDS, ...(FOUND_NUMBERS.withoutPayShare > 0 ? TOGETHER_KINDS : [])]).filter(kind => /^[a-z_]+$/.test(kind));
  const ofKinds = `i.kind IN (${kinds.map(sqlLiteral).join(",") || "''"})`;
  // Kinds that were asked for are answered as asked.
  const anyKind = !query.kinds?.length && (query.addressedAnyKind ?? FOUND_NUMBERS.addressedAnyKind);
  const ownWords = anyKind && (query.ownWordsAnyKind ?? FOUND_NUMBERS.ownWordsAnyKind);
  const theirs = ownWords ? " OR i.extra ->> 'poster_role' IN ('founder','employee')" : "";
  const routes = ["posted_email", ...(FOUND_NUMBERS.foundAddressCounts ? ["found_email"] : [])];
  const country = query.country && /^[A-Za-z]{2}$/.test(query.country) ? query.country.toUpperCase() : null;
  const exclude = (query.exclude ?? []).flatMap(name => foundNameOf(name) ?? []);
  // 512 in production (peopleSearch.ts INDEX_DIMENSIONS); a title's first numbers are compared with as many as the card has.
  const dims = (query.person ?? query.about)?.length ?? 0;
  if (query.person && query.about && query.person.length !== query.about.length) throw new Error("the two vectors differ in length");
  const near = (name: string) => `(1 - (public.subvector(i.title_embedding, 1, ${dims}) OPERATOR(public.<=>) (SELECT ${name} FROM q)))`;
  const closeness = query.person && query.about ? `(${1 - FOUND_NUMBERS.aboutShare} * ${near("person")} + ${FOUND_NUMBERS.aboutShare} * ${near("about")})`
    : query.person ? near("person") : query.about ? near("about") : "NULL::float8";
  const where = [
    "i.status = 'open'", "i.stage = 'itemized'",
    `i.member_view IN (${SHOWN_VIEWS.map(sqlLiteral).join(",")})`,
    anyKind ? `(${ofKinds} OR (((i.member_view = 'interest' AND i.contact_route IN (${routes.map(sqlLiteral).join(",")}))${theirs}) AND (i.kind IS NULL OR i.kind IN (${ADDRESSED_KINDS.map(sqlLiteral).join(",")}))))` : ofKinds,
    "(i.deadline IS NULL OR i.deadline > now())",
    query.person || query.about ? "i.title_embedding IS NOT NULL" : "",
    // Open to their country, to anywhere, or the post does not say: what is not stated is not a no.
    country ? `(i.worldwide IS TRUE OR i.country_code = ${sqlLiteral(country)} OR i.countries ? ${sqlLiteral(country)} OR (i.worldwide IS NULL AND i.country_code IS NULL AND i.countries = '[]'::jsonb))` : "",
    exclude.length ? `left(replace(i.id::text, '-', ''), 12) NOT IN (${exclude.map(sqlLiteral).join(",")})` : "",
    // A contract posting the posting search already brought them is on their page as that role.
    `NOT EXISTS (SELECT 1 FROM public.talent_opportunity_recommendation r WHERE r.talent_id = ${uuid(query.personId)} AND r.role_id = i.role_id)`,
    wordsSql(query.words ?? []),
  ].filter(Boolean);
  const limit = Math.max(1, Math.min(200, Math.floor(query.limit)));
  const lead = query.addressLead && query.addressLead > 0 && (query.person || query.about)
    ? ` + CASE WHEN i.member_view = 'interest' AND i.contact_route IN (${routes.map(sqlLiteral).join(",")}) THEN ${Number(query.addressLead)} ELSE 0 END` : "";
  return `${query.person || query.about ? `WITH q AS MATERIALIZED (SELECT ${query.person ? vectorSql(query.person) : "NULL::public.halfvec"} AS person, ${query.about ? vectorSql(query.about) : "NULL::public.halfvec"} AS about)\n` : ""}SELECT ${COLUMNS.map(column => `i.${column}`).join(", ")}, ${closeness} AS closeness
FROM public.${FOUND_TABLE} i
WHERE ${where.join("\n  AND ")}
ORDER BY ${HIDDEN_LAST}${closeness}${AGED}${UNCLEAR}${lead} DESC NULLS LAST, i.posted_at DESC NULLS LAST, i.id
LIMIT ${limit}`;
}

async function runSql(admin: TalentAdminClient, sql: string): Promise<Row[]> {
  const { data, error } = await (admin as any).rpc("search_external_roles_v2", { p_sql: sql });
  if (error) throw new Error(`found work: ${error.message}`);
  return ((Array.isArray(data) ? data : data ? [data] : []) as unknown[]).map(row => json(row)).filter((row): row is Row => Boolean(row) && typeof row === "object");
}

async function countryOf(admin: TalentAdminClient, personId: string): Promise<string | null> {
  const { data, error } = await (admin as any).from("talent_location_facets").select("country_code").eq("talent_id", personId).maybeSingle();
  if (error) return null; // Not knowing where they are leaves nothing out.
  return text(data?.country_code)?.toUpperCase() ?? null;
}

async function blockedBy(admin: TalentAdminClient, personId: string): Promise<string[]> {
  const { data } = await (admin as any).from("talent_setting").select("blocked_companies").eq("user_id", personId).maybeSingle();
  return strings(data?.blocked_companies);
}

export type FoundResult = {
  items: FoundWork[];
  /** "meaning": ordered by how close each title is to the person; "newest": no vector could be had. */
  method: "meaning" | "words" | "newest";
  /** Whether the person's country was known and used. */
  country: string | null;
  /** Posts the search brought that this person cannot take, with why (foundAbility.ts). Absent when none was left out. */
  left?: FoundLeft[];
};

/** One post left out for one person: its file name and each condition that rules them out. */
export type FoundLeft = { name: string; why: string[] };

/**
 * Found work for one person, closest first, with at most FOUND_NUMBERS.perPoster from one poster. `about` is a
 * category's text when one is being filled; `words` a search Harper typed. The caller (Harper) reads them and decides
 * which go on the person's page.
 */
export async function foundFor(admin: TalentAdminClient, store: ConnectionStore, args: {
  personId: string; about?: string; words?: readonly string[]; exclude?: readonly string[]; limit: number; kinds?: readonly string[];
}): Promise<FoundResult> {
  const [[card], country, blocked, shown] = await Promise.all([
    readPersonCards(admin, store, [args.personId]), countryOf(admin, args.personId), blockedBy(admin, args.personId),
    // Not being able to read their jobs and schools leaves nothing out, as with their country.
    FOUND_ABILITY.on ? abilityRows(admin, args.personId).catch(() => null) : null,
  ]);
  if (!card || card.deleted) return { items: [], method: "newest", country };
  const profile = shown ? abilityProfile(card, country, shown) : null;
  const left: FoundLeft[] = [];
  const result = (found: Omit<FoundResult, "left">): FoundResult => (left.length ? { ...found, left } : found);
  const about = args.about?.trim() ?? "";
  let person: Float32Array | null = null, aboutVector: Float32Array | null = null;
  try {
    [person, aboutVector] = await Promise.all([
      cardVectors(store, [card]).then(vectors => vectors.get(card.personId) ?? null),
      about ? textVector(store, `found-about:${textHash(about)}`, about) : null,
    ]);
  } catch (error) {
    console.warn("[connections] found work is not ordered by meaning", error instanceof Error ? error.message : String(error));
  }
  const kept = (rows: Row[]) => ableOnly(withoutTheirOwn(rows.flatMap(row => fromRow(row) ?? []), card, blocked), profile, left);
  // Read more than is shown: some fall to the one-poster and one-source limits, the person's own company and companies they blocked.
  const read = Math.min(200, args.limit * 8 + 8);
  // A search Harper typed, and kinds asked for, are answered as asked: the limits are for what Harper is handed without asking.
  const bySource = !args.words?.length && !args.kinds?.length;
  const rows = await runSql(admin, foundSql({ ...args, person, about: aboutVector, country, limit: read, ...(bySource ? { addressLead: FOUND_NUMBERS.addressLead } : {}) }));
  // What is handed over, without the posts whose poster Harper knows to be past asking (foundPosters.ts); the next ones take their places.
  const handed = async (items: FoundWork[]): Promise<FoundWork[]> => {
    const past = new Set<string>(), asked = new Set<string>();
    for (let round = 0; ; round += 1) {
      const chosen = handOver(items.filter(item => !past.has(item.id)), args.limit, bySource);
      const unread = chosen.filter(item => item.address && !asked.has(item.id));
      if (!unread.length || round >= 8) return chosen.filter(item => !past.has(item.id));
      for (const item of unread) asked.add(item.id);
      const standings = await pastAsking(admin, store, unread, { personId: args.personId, unasked: bySource });
      if (!standings.size) return chosen;
      for (const id of standings.keys()) past.add(id);
    }
  };
  if (person || aboutVector) return result({ items: await handed(kept(rows)), method: "meaning", country });
  // No vector: the newest that share rare words with their card, as people are ranked when meaning cannot be had.
  const items = kept(rows);
  const scores = wordScores([cardSearchText(card), about].join("\n"), items.map(item => [item.title, item.summary ?? ""].join("\n")));
  const shared = items.map((item, index) => ({ item, score: scores[index] })).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score).map(entry => entry.item);
  return result(shared.length ? { items: await handed(shared), method: "words", country }
    : { items: await handed(items), method: "newest", country });
}

/** foundPosters.ts for these posts, by their addresses. What cannot be read leaves nothing out. */
export async function pastAsking(admin: TalentAdminClient, store: ConnectionStore, items: readonly FoundWork[], options: { personId: string; unasked: boolean }) {
  try {
    const addressed = await Promise.all(items.map(async item => ({ id: item.id, name: item.name, postedAt: item.postedAt, address: (await addressFor(admin, item))?.address ?? "" })));
    return await posterStandings(admin, store, addressed.filter(item => item.address), options);
  } catch (error) {
    console.warn("[connections] whether posters are past asking was not read", error instanceof Error ? error.message : String(error));
    return new Map<string, never>();
  }
}

/**
 * The posts this person can take, in the order given: one whose stated conditions their profile rules out is taken
 * out and noted in `left` with why. Without a profile (the check is off, or their rows could not be read) all stay.
 */
export function ableOnly(items: FoundWork[], profile: AbilityProfile | null, left: FoundLeft[] = []): FoundWork[] {
  if (!profile) return items;
  return items.filter(item => {
    const why = leftOut(ableTo(item, profile));
    if (why) left.push({ name: item.name, why });
    return !why;
  });
}

/**
 * Posts that give an address first, each group in the order given, and after all of them the posts that give no hint of
 * where they are open. Only for what Harper is handed without asking.
 */
export function addressFirst(items: FoundWork[], unasked: boolean): FoundWork[] {
  if (!unasked) return items;
  // An address in the post, then one found elsewhere, then the rest.
  // With a lead they already stand where they should (foundSql).
  const ordered = (some: FoundWork[]) => !FOUND_NUMBERS.addressFirst || FOUND_NUMBERS.addressLead > 0 ? some
    : [...some.filter(item => item.addressFrom === "post"), ...some.filter(item => item.address && item.addressFrom !== "post"), ...some.filter(item => !item.address)];
  return [...ordered(items.filter(item => !item.openUnclear)), ...ordered(items.filter(item => item.openUnclear))];
}

/** Nothing fixed is paid for it as far as the post says: a co-founder, a teammate or a talk is looked for without pay being named, or the post says unpaid, a share or commission only. */
export function withoutPay(item: Pick<FoundWork, "kind" | "pay">): boolean {
  const status = item.pay?.status;
  if (status === "stated" || status === "paid") return false;
  return status === "unpaid" || status === "share" || status === "commission" || (TOGETHER_KINDS as readonly string[]).includes(item.kind ?? "");
}

/**
 * What is handed over: the paid ones by the limits of `spread`, then at most FOUND_NUMBERS.withoutPayShare that pay
 * nothing fixed. When the paid ones fill the places, one without pay takes the last place only if it is closer to the
 * person than the post that stood there. What was asked for by words or kind is only held to one per poster.
 * Posts that hide who is hiring behind a search firm come last, and only into places the rest leaves empty.
 */
export function handOver(items: FoundWork[], limit: number, unasked: boolean): FoundWork[] {
  const first = firstOf(items.filter(item => !item.middleman), limit, unasked);
  const room = Math.min(limit - first.length, unasked ? Math.max(1, Math.ceil(limit * FOUND_NUMBERS.forOthersShare)) : limit);
  return room > 0 ? [...first, ...spread(items.filter(item => item.middleman), room)] : first;
}

function firstOf(items: FoundWork[], limit: number, unasked: boolean): FoundWork[] {
  if (!unasked) return spread(items, limit);
  const paid = spread(addressFirst(items.filter(item => !withoutPay(item)), true), limit, true);
  const more = spread(items.filter(withoutPay), Math.floor(limit * FOUND_NUMBERS.withoutPayShare));
  const added: FoundWork[] = [];
  for (const item of more) {
    if (paid.length + added.length >= limit) {
      if (!paid.length || (item.closeness ?? 0) <= (paid[paid.length - 1].closeness ?? 0)) break;
      paid.pop();
    }
    added.push(item);
  }
  return [...paid, ...added];
}

function withoutTheirOwn(items: FoundWork[], card: PersonCard, blocked: readonly string[]): FoundWork[] {
  const kept = new Set([...card.currentCompanies, ...blocked.map(posterKey)].filter(Boolean));
  return items.filter(item => ![item.poster, item.employer].some(name => name && kept.has(posterKey(name))));
}

const FOR_OTHERS = "for others";

/**
 * At most perPoster from one poster, in the order given; a post that names no company counts for the profile it was
 * written from, and one without either for its source. With `bySource`, one source also takes at most its share of the
 * places while others have something to show: what it would have taken beyond that is held back, and comes in only when
 * the others run out. Posts written for others (accounts that pass postings on, and search firms unless they name the
 * company) stop at their own share and do not come back in.
 * The order stays the one given.
 */
export function spread(items: FoundWork[], limit: number, bySource = false): FoundWork[] {
  const posters = new Map<string, number>(), sources = new Map<string, number>();
  const shown: Array<{ item: FoundWork; at: number }> = [], held: Array<{ item: FoundWork; at: number }> = [];
  const perSource = bySource ? Math.max(FOUND_NUMBERS.perSource, Math.ceil(limit * FOUND_NUMBERS.sourceShare)) : Infinity;
  const forOthers = bySource ? Math.max(1, Math.ceil(limit * FOUND_NUMBERS.forOthersShare)) : Infinity;
  const posterOf = (item: FoundWork) => (item.poster ? posterKey(item.poster) : item.writtenFrom ? `from:${item.writtenFrom}` : `source:${item.source}`);
  const shareOf = (item: FoundWork) => {
    if (!FOUND_NUMBERS.ownPeopleFree || !item.posterRole) return item.source;
    if (item.posterRole === "relay" || (item.posterRole === "search_firm" && !item.employerNamed)) return FOR_OTHERS;
    return item.address ? null : item.source;
  };
  const take = (entry: { item: FoundWork; at: number }) => {
    const key = posterOf(entry.item);
    if ((posters.get(key) ?? 0) >= FOUND_NUMBERS.perPoster) return;
    posters.set(key, (posters.get(key) ?? 0) + 1);
    const share = shareOf(entry.item);
    if (share) sources.set(share, (sources.get(share) ?? 0) + 1);
    shown.push(entry);
  };
  for (const [at, item] of items.entries()) {
    if (shown.length >= limit) break;
    const share = shareOf(item);
    const full = share === FOR_OTHERS ? forOthers : perSource;
    if (share && (sources.get(share) ?? 0) >= full) { if (share !== FOR_OTHERS) held.push({ item, at }); }
    else take({ item, at });
  }
  for (const entry of held) {
    if (shown.length >= limit) break;
    take(entry);
  }
  return shown.sort((a, b) => a.at - b.at).map(entry => entry.item);
}

// --- the text Harper reads -------------------------------------------------------------------------------------------

/** Where found work is from and what it leaves out, as the folder, the index line and the lists say it after "paid work found on" or "from". */
export const FOUND_WHAT = FOUND_NUMBERS.addressedAnyKind
  ? "job boards and public posts, full-time jobs included when their writer can be written to"
  : "job boards that is not a full-time job";

const KINDS: Record<string, string> = {
  full_time: "full-time job", contract: "contract work", part_time: "part-time work", freelance: "freelance project", advisory: "advising", internship: "internship",
  cofounder: "looking for a co-founder", team: "looking for a teammate (a side project or a team just starting)", coffee_chat: "a coffee chat: a talk, not work",
};
const PERIODS: Record<string, string> = { hour: "an hour", day: "a day", week: "a week", month: "a month", year: "a year", project: "for the project" };
// `full_time`: the board marks it as full-time hours (a contract worked like a job for its length), so not something done beside a job.
const SLOTS: Record<string, string> = { weekend: "weekends", weekday_evening: "weekday evenings", weekday_day: "weekdays in working hours", full_time: "full-time hours for its length" };

const amount = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Without an amount in numbers: whether it pays, as the post says it. An amount that was not said is never made to sound like no pay, or the other way round. */
const PAY_WORDS: Record<PayStatus, string> = {
  stated: "an amount is written in the post", paid: "paid, but the amount is not stated in the post", commission: "commission only, nothing fixed is paid",
  share: "no pay: a share of the equity or the income instead", unpaid: "unpaid, the post says so", unknown: "the post does not say whether it pays",
};

/** What the post says it pays, in the post's own money and period; without an amount, whether it pays at all. */
export function payLine(pay: FoundPay | null): string {
  if (!pay) return "no amount is stated in the post";
  if (pay.min === null && pay.max === null) {
    const status = pay.status ?? "unknown";
    return `${PAY_WORDS[status]}${pay.words && status !== "unknown" && status !== "paid" ? ` ("${pay.words}")` : ""}`;
  }
  const range = pay.min !== null && pay.max !== null && pay.min !== pay.max ? `${amount(pay.min)}–${amount(pay.max)}` : amount((pay.min ?? pay.max)!);
  const amountText = [pay.currency, range, pay.period ? PERIODS[pay.period] ?? pay.period : "", pay.status === "commission" || pay.status === "share" ? `(${PAY_WORDS[pay.status]})` : ""].filter(Boolean).join(" ");
  return pay.basis === "estimated" ? `${amountText} (an estimate by the site that listed it; the post states no amount)`
    : pay.basis === "listed" ? `${amountText} (as the listing site gives it; not checked against the post)` : amountText;
}

export function foundWhere(item: FoundWork): string {
  const mode = item.workMode === "remote" ? "remote" : item.workMode === "hybrid" ? "partly on site" : item.workMode === "onsite" ? "on site" : "";
  // "Remote" says nothing of which countries may take it: where the post does not say, the line says so.
  const from = item.worldwide ? `open to people anywhere${item.openRead ? " (as read from the post)" : ""}`
    : item.countries.length ? `open to people in ${item.countries.join(", ")}${item.openRead ? " (as read from the post)" : ""}` : "which countries it is open to is not stated";
  return [mode, item.place, from].filter(Boolean).join(" · ");
}

export function foundTime(item: FoundWork): string {
  return [
    item.hoursPerWeek !== null ? `about ${amount(item.hoursPerWeek)} hours a week` : item.hoursText ?? "",
    item.timeSlots.map(slot => SLOTS[slot] ?? slot).join(", "),
    item.duration ?? "",
  ].filter(Boolean).join(" · ") || "not stated";
}

/** How a stored time is written for the reader: the caller passes the workspace's day formatter (LLM date contract). */
export type DayText = (value: string) => string;
const utcDay: DayText = value => new Date(value).toISOString().slice(0, 10);
const dayWith = (day: DayText) => (value: string | null) => (value && !Number.isNaN(Date.parse(value)) ? day(value) : null);

/** How the person answers it, in words Harper can act on. */
export function respondLine(item: FoundWork): string {
  if (item.respond === "apply_link" && item.replyThere)
    return "They open the post through the link and answer whoever wrote it there themselves (a reply or a message). Harper cannot write there for them, and cannot tell them whether it reached anyone.";
  if (item.respond === "apply_link")
    return item.platform
      ? `They read it and apply on ${item.platform} themselves, through the link. Harper cannot apply or write for them there, and cannot tell them whether it reached anyone.`
      : "They read it and apply themselves, through the link. Harper cannot tell them whether it reached anyone.";
  if (item.address && item.addressFrom === "elsewhere")
    return "The post gives no address, but one was found elsewhere for whoever posted it, so Harper can write to them for the person. It is less certain to reach the right person than an address in the post. Nothing goes out until they say they want it to.";
  if (item.address) return "The post gives an address to write to, so Harper can write to whoever posted it for them. Nothing goes out until they say they want it to.";
  return "The post gives a way Harper can use for them (an application form anyone can fill in). Nothing goes out until they say they want it to.";
}

/** One line for a list: enough to see whether the file is worth reading for this person. */
export function foundIndexLine(item: FoundWork): string {
  return `- ${foundPath(item.name)} · ${[item.title, item.poster, KINDS[item.kind ?? ""] ?? item.kind, `pay: ${payLine(item.pay)}`, foundWhere(item)].filter(Boolean).join(" · ")}`;
}

/**
 * What every file under found/ is, said once where several are shown together. The wording keeps clear of how Harper
 * looks for people ("outside Harper", "beyond"): a person's own inputs never say that (tools/connections.test.ts).
 */
export const FOUND_NOTE = "Paid work Harper's collector read on job boards: not a request from a member, and nobody at Harper has spoken with whoever posted it. Each states only what its post states. One is on their opportunities page only once you put it there (upsert_opportunities with its file as target and a line on why it is for them). A few look for a co-founder, a teammate or a coffee chat and may pay nothing: their Pay line says what the post says of pay, and when you put one on their page your line says it to them plainly.";

/** The facts of one post, as lines. */
function factLines(item: FoundWork, day: DayText): string[] {
  const dayOf = dayWith(day);
  const closes = item.openEnded ? "open until filled" : dayOf(item.deadline) ? `closes ${dayOf(item.deadline)}` : "no closing date is stated";
  return [
    `- Kind: ${KINDS[item.kind ?? ""] ?? item.kind ?? "not stated"}`,
    `- Posted by: ${item.poster ?? "not stated"}${item.posterRole ? ` (${POSTER_ROLES[item.posterRole]})` : item.posterType === "person" ? " (a person, not a company)" : ""}`,
    item.middleman ? "- Who is hiring: the post does not say. It can only be answered through whoever posted it."
      : item.employer && posterKey(item.employer) !== posterKey(item.poster ?? "") ? `- Who is hiring: ${item.employer} (as read from the post)` : "",
    `- Pay: ${payLine(item.pay)}`,
    `- Time: ${foundTime(item)}`,
    `- Where: ${foundWhere(item)}`,
    `- ${[dayOf(item.postedAt) ? `Posted ${dayOf(item.postedAt)}` : "Posting date not stated", closes].join(" · ")}`,
    item.language ? `- Language of the post: ${item.language}` : "",
    item.must.length ? `- It asks for: ${item.must.join("; ")}` : "",
    FOUND_ABILITY.on && asksAnything(item.asks) && asksLine(item.asks) ? `- Its listing states: ${asksLine(item.asks)}` : "",
    item.nice.length ? `- Good to have: ${item.nice.join("; ")}` : "",
    item.summary ? `- In one line: ${item.summary}` : "",
    `- Link: ${item.link}`,
    `- How they answer it: ${respondLine(item)}`,
    item.bodyKept ? "" : "- The collector kept one line and the link for this post, not its text: the rest is behind the link.",
  ].filter(Boolean);
}

/** The file Harper reads. Only what the post states; where it states nothing, the file says so. `wanted`: wantedLines. */
export function renderFound(item: FoundWork, day: DayText = utcDay, wanted: readonly string[] = []): string {
  return [`# ${foundPath(item.name)}`, FOUND_NOTE, "", `## ${item.title}`, ...factLines(item, day), ...wanted.map(line => `- ${line}`)].join("\n");
}

/** The address there is for whoever posted it, and how sure it is. */
export const addressLine = (address: string, from: "post" | "elsewhere") => from === "post" ? `The post gives this address for answering it: ${address}`
  : `The post gives no address. This one was found elsewhere for whoever posted it, and it has not been shown to reach them: ${address}`;

/**
 * How that address is written to: what the mail is in Harper, what it needs and what starts it. It goes wherever the
 * address goes, the run a press starts (career/harper/foundRuns.ts) and the file of a post they want. With the address
 * alone a real model took the mail for an application from the person's own Gmail, found none connected, and gave
 * them the text to send themselves (docs/evaluation/found-wanted, 2026-12-24).
 * What the post asks for is named because, without it, a mail gave the post's own hours and length as what the person
 * had offered, and neither sent nor asked for the CV the post wanted (the same runs).
 */
export const FOUND_WRITING = "You write to whoever posted it yourself, as Harper: that is a request of this person's (requests/<name>/) asked of this one address. REQUEST.md names the post and the address. SHARE.md is all the mail is written from, by a run that sees neither the post nor this person's profile, so what this person has done stands apart there from what the post asks for, and goes no further than their profile and their own words. When the post asks for something (a CV or a link, a rate, hours, a start date, the size of what they ran), it is answered only with what their profile or their own words say. That the pay, hours or length in the post suit them is one of those things: until they say so, SHARE.md says only that they are interested in the work. What neither says is never written as theirs: ask them for it in the same message that shows them what you would tell, and until they answer, the mail leaves it out. The mail is Harper's, so no mail account of this person's is used. Until they say you may write, the request is a draft and nobody is written to; set_request with asking, in the reply to their yes, has it written.";

/** What the file of a post they said they want adds: that they did, the address, and how it is written to. */
export const wantedLines = (at: string, found: { address: string; from: "post" | "elsewhere" }, day: DayText = utcDay): string[] =>
  [`This person said on their opportunities page that they want it (${day(at)}).`, addressLine(found.address, found.from), FOUND_WRITING];

/** Several at once, for a run that weighs them: the note once, then each under its file name. */
export function renderFoundList(items: readonly FoundWork[], day: DayText = utcDay): string {
  return items.map(item => [`### ${foundPath(item.name)} · ${item.title}`, ...factLines(item, day)].join("\n")).join("\n\n");
}

// --- what the person said about them ---------------------------------------------------------------------------------

/** `interested`: they want it; `applied`: they opened the link to apply; `dismissed`: not for them. */
export type FoundAnswer = "interested" | "applied" | "dismissed";
export type FoundState = {
  answers: Record<string, { answer: FoundAnswer; at: string; reason?: string }>;
  /** Found work a default run started from, by name, with the run that last did: the next default run starts from others. */
  weighed: Record<string, { run: string; at: string }>;
  /**
   * Posts for which a run that may write to whoever posted them was started, and which kind of address it had. `guest`: the id
   * of the mail thread kept for that address (guests.ts guestIdOf, made from it and not telling it), to count what came of it.
   * Absent until there is one.
   */
  wanted?: Record<string, { at: string; from: "post" | "elsewhere"; guest?: string }>;
  /** Posts left out because their stated conditions rule this person out, with why. Absent until there is one. Shown to nobody. */
  unable?: Record<string, { at: string; why: string[] }>;
  /** Posts with an address that were handed to Harper for them, with when: each also stands in the post's own folder, to count the people (foundPosters.ts). */
  handed?: Record<string, string>;
};
/** How many of the weighed are remembered, newest kept: enough for a year of weekly runs. */
const WEIGHED_KEPT = 300;
const record = (value: unknown): Record<string, any> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {});
const parseState = (body: string | undefined): FoundState => {
  try {
    const parsed = record(body ? JSON.parse(body) : {});
    const wanted = record(parsed.wanted), unable = record(parsed.unable), handed = record(parsed.handed);
    return { answers: record(parsed.answers), weighed: record(parsed.weighed), ...(Object.keys(wanted).length ? { wanted } : {}), ...(Object.keys(unable).length ? { unable } : {}), ...(Object.keys(handed).length ? { handed } : {}) };
  } catch {
    return { answers: {}, weighed: {} };
  }
};

const stateFile = (personId: string) => `people/${personId}/found.json`;

export async function foundState(store: ConnectionStore, personId: string): Promise<FoundState> {
  return parseState((await store.readFile(stateFile(personId)))?.body);
}

/** Changes their state file, again from what stands there when someone else wrote in between. */
async function changeState(store: ConnectionStore, personId: string, change: (state: FoundState) => void): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const file = await store.readFile(stateFile(personId));
    const state = parseState(file?.body);
    change(state);
    try {
      await store.writeFile(stateFile(personId), JSON.stringify(state, null, 1), file?.revision ?? null, null);
      return;
    } catch (error) {
      if (!(error instanceof StoreConflict) || attempt >= 4) throw error;
    }
  }
}

/** Their answer to one piece of found work. A later answer replaces an earlier one. */
export async function answerFound(store: ConnectionStore, args: { personId: string; name: string; answer: FoundAnswer; reason?: string; at?: Date }): Promise<void> {
  const name = foundNameOf(args.name);
  if (!name) throw new Error("not a file under found/");
  await changeState(store, args.personId, state => {
    state.answers[name] = { answer: args.answer, at: (args.at ?? new Date()).toISOString(), ...(args.reason?.trim() ? { reason: args.reason.trim().slice(0, 300) } : {}) };
  });
}

// --- searches that found too little ----------------------------------------------------------------------------------

/**
 * When a search Harper typed in found/ comes back with fewer than `below` posts, the words are counted so that the
 * collector searches for them first (data_sc opportunities: demand.requests, `collect --requests`). What is kept is
 * the words, the person's country and how many different people it happened to on a day; who they were is not kept
 * (a short hash that differs by day and by words tells one person's repeats apart and is never exported). Only words
 * at least `minPeople` people came up short on are handed to the collector, so one person's own words do not leave.
 * First values, set by Claude on 2026-12-24.
 */
export const SHORT_SEARCH = { below: 3, keptDays: 14, days: 7, minPeople: 2, maxChars: 60 } as const;
const SHORT_FILE = "system/found-short-searches.json";
type ShortSearches = { days: Record<string, Record<string, { n: number; who: string[] }>> };

/** The words as they are counted, or null when they should not be kept (empty, long, or carrying an address, a link or a number). */
export function shortSearchWords(words: readonly string[]): string | null {
  const text = words.map(word => String(word ?? "").trim()).filter(Boolean).join(" ").toLowerCase().replace(/\s+/g, " ").trim();
  if (!text || text.length > SHORT_SEARCH.maxChars || /@|https?:|www\.|\d{5,}/.test(text)) return null;
  return text;
}

const parseShort = (body: string | null | undefined): ShortSearches => {
  try {
    const raw = JSON.parse(body ?? "") as ShortSearches;
    return raw && typeof raw === "object" && raw.days && typeof raw.days === "object" ? raw : { days: {} };
  } catch {
    return { days: {} };
  }
};

/** Counts one search that came up short. Never fails the search it is called from. */
export async function noteShortSearch(store: ConnectionStore, args: { personId: string; words: readonly string[]; country: string | null; got: number; at?: Date }): Promise<boolean> {
  const words = shortSearchWords(args.words);
  if (!words || args.got >= SHORT_SEARCH.below) return false;
  const at = args.at ?? new Date(), day = at.toISOString().slice(0, 10);
  const key = `${(args.country ?? "").toUpperCase()}|${words}`;
  const who = textHash(`${day}|${key}|${args.personId}`).slice(0, 10);
  const oldest = new Date(at.getTime() - SHORT_SEARCH.keptDays * 86_400_000).toISOString().slice(0, 10);
  try {
    for (let attempt = 0; ; attempt++) {
      const file = await store.readFile(SHORT_FILE);
      const state = parseShort(file?.body);
      const entry = ((state.days[day] ??= {})[key] ??= { n: 0, who: [] });
      entry.n += 1;
      if (!entry.who.includes(who)) entry.who.push(who);
      for (const kept of Object.keys(state.days)) if (kept < oldest) delete state.days[kept];
      try {
        await store.writeFile(SHORT_FILE, JSON.stringify(state), file?.revision ?? null, null);
        return true;
      } catch (error) {
        if (!(error instanceof StoreConflict) || attempt >= 4) throw error;
      }
    }
  } catch (error) {
    console.warn("[connections] a short search was not counted", error instanceof Error ? error.message : String(error));
    return false;
  }
}

/**
 * What the collector is handed: words -> on how many person-days they came up short in the last `days` days, for
 * words that at least `minPeople` people came up short on. The same shape as the collector's demand file.
 */
export async function shortSearchRequests(store: ConnectionStore, now: Date = new Date()): Promise<{ as_of: string; days: number; requests: Record<string, number>; by_country: Record<string, Record<string, number>> }> {
  const state = parseShort((await store.readFile(SHORT_FILE))?.body);
  const since = new Date(now.getTime() - SHORT_SEARCH.days * 86_400_000).toISOString().slice(0, 10);
  const people = new Map<string, number>(), byCountry: Record<string, Record<string, number>> = {};
  for (const [day, entries] of Object.entries(state.days)) {
    if (day <= since) continue;
    for (const [key, entry] of Object.entries(entries)) {
      const [country, ...rest] = key.split("|"), words = rest.join("|"), count = Array.isArray(entry?.who) ? entry.who.length : 0;
      people.set(words, (people.get(words) ?? 0) + count);
      ((byCountry[country || "unknown"] ??= {})[words] = (byCountry[country || "unknown"][words] ?? 0) + count);
    }
  }
  const kept = new Set([...people].filter(([, count]) => count >= SHORT_SEARCH.minPeople).map(([words]) => words));
  return {
    as_of: now.toISOString().slice(0, 10), days: SHORT_SEARCH.days,
    requests: Object.fromEntries([...people].filter(([words]) => kept.has(words)).sort((a, b) => b[1] - a[1])),
    by_country: Object.fromEntries(Object.entries(byCountry).map(([country, words]) => [country, Object.fromEntries(Object.entries(words).filter(([word]) => kept.has(word)))]).filter(([, words]) => Object.keys(words as object).length)),
  };
}

/**
 * A default run started from these. Kept so that the next default run starts from found work none has weighed yet
 * instead of the same closest few each time; what Harper made of them is not recorded here (it is on their page or it is not).
 */
export async function noteWeighed(store: ConnectionStore, args: { personId: string; names: readonly string[]; runId: string; at?: Date }): Promise<void> {
  const names = args.names.flatMap(written => foundNameOf(written) ?? []);
  if (!names.length) return;
  const at = (args.at ?? new Date()).toISOString();
  await changeState(store, args.personId, state => {
    for (const name of names) state.weighed[name] = { run: args.runId, at };
    const kept = Object.entries(state.weighed).sort(([, a], [, b]) => String(b.at).localeCompare(String(a.at))).slice(0, WEIGHED_KEPT);
    state.weighed = Object.fromEntries(kept);
  });
}

/**
 * These posts, which Harper can write to, were handed over for this person. Counted by post (foundPosters.ts), whether
 * or not the limit is on. What is older than the days it counts for is cleared here, so the count does not grow for good.
 */
export async function noteHanded(store: ConnectionStore, args: { personId: string; items: ReadonlyArray<Pick<FoundWork, "name" | "address">>; at?: Date }): Promise<void> {
  const now = args.at ?? new Date(), at = now.toISOString(), old = new Date(now.getTime() - POSTER_NUMBERS.shownDays * 86_400_000).toISOString();
  const names = args.items.flatMap(item => (item.address ? [item.name] : []));
  if (!names.length) return;
  let over: string[] = [];
  await changeState(store, args.personId, state => {
    const handed = { ...state.handed, ...Object.fromEntries(names.map(name => [name, at])) };
    over = Object.keys(handed).filter(name => handed[name] < old);
    for (const name of over) delete handed[name];
    state.handed = handed;
  });
  const file = (name: string) => `${shownFolder(name)}${args.personId}`;
  await Promise.all([
    // Handed to them before: the first time counts.
    ...names.map(name => store.writeFile(file(name), at, null, null).catch(error => { if (!(error instanceof StoreConflict)) throw error; })),
    ...over.map(name => store.deleteFile(file(name))),
  ]);
}

/** How many of the left-out are remembered, newest kept. */
const UNABLE_KEPT = 300;

/**
 * Posts that were left out for this person because they cannot take them, with why. Kept so that it can be seen
 * afterwards why a post never reached someone, and counted; nothing reads it to decide anything. Writes only when a
 * post is new here or its reasons changed, so reading the same list again writes nothing.
 */
export async function noteUnable(store: ConnectionStore, args: { personId: string; left: readonly FoundLeft[]; at?: Date }): Promise<boolean> {
  const left = args.left.flatMap(entry => (foundNameOf(entry.name) ? [{ name: foundNameOf(entry.name)!, why: entry.why.slice(0, 6) }] : []));
  if (!left.length) return false;
  const at = (args.at ?? new Date()).toISOString();
  for (let attempt = 0; ; attempt++) {
    const file = await store.readFile(stateFile(args.personId));
    const state = parseState(file?.body);
    const unable = (state.unable ??= {});
    const fresh = left.filter(entry => (unable[entry.name]?.why ?? []).join("\n") !== entry.why.join("\n"));
    if (!fresh.length) return false;
    for (const entry of fresh) unable[entry.name] = { at, why: entry.why };
    state.unable = Object.fromEntries(Object.entries(unable).sort(([, a], [, b]) => String(b.at).localeCompare(String(a.at))).slice(0, UNABLE_KEPT));
    try {
      await store.writeFile(stateFile(args.personId), JSON.stringify(state, null, 1), file?.revision ?? null, null);
      return true;
    } catch (error) {
      if (!(error instanceof StoreConflict) || attempt >= 4) throw error;
    }
  }
}

/** A run that may write to whoever posted this was started for them. Kept for the counts below; it starts nothing itself. */
export async function noteWanted(store: ConnectionStore, args: { personId: string; name: string; from: "post" | "elsewhere"; address?: string; at?: Date }): Promise<void> {
  const name = foundNameOf(args.name);
  if (!name) return;
  await changeState(store, args.personId, state => {
    (state.wanted ??= {})[name] = { at: (args.at ?? new Date()).toISOString(), from: args.from, ...(args.address ? { guest: guestIdOf(args.address) } : {}) };
  });
}

/**
 * The member half of the counts from collected post to answer (the collector half: data_sc `scorecard --funnel`).
 * Counted over everyone's found.json, in the last `days` days and in all: people Harper weighed found work for, what
 * they answered, for how many posts a run that may write to the poster was started, by the kind of address, and what came
 * of those in the mail thread kept for the address (guests.ts): written to, not delivered, answered. A build that sends
 * nothing to people outside records its mail as "recorded"; that counts as written.
 * Numbers only; nobody is named. A run started before the thread was noted (2026-12-25) counts as started only.
 */
export async function foundFunnel(store: ConnectionStore, now: Date = new Date(), days = 7) {
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const zero = () => ({ people_weighed_for: 0, posts_weighed: 0, interested: 0, applied: 0, dismissed: 0, people_answered: 0, wanted_post_address: 0, wanted_found_address: 0,
    written_post_address: 0, written_found_address: 0, answered_post_address: 0, answered_found_address: 0, not_delivered: 0 });
  const recent = zero(), all = zero();
  const threads = new Map<string, Promise<GuestMail[]>>();
  const threadOf = (guest: string) => threads.get(guest) ?? threads.set(guest, guestMails(store, guest)).get(guest)!;
  for (const file of await store.listFiles("people/")) {
    if (!file.path.endsWith("/found.json")) continue;
    const state = parseState(file.body);
    for (const [bucket, from] of [[all, ""], [recent, since]] as const) {
      const weighed = Object.values(state.weighed).filter(entry => String(entry?.at ?? "") >= from);
      const answers = Object.values(state.answers).filter(entry => String(entry?.at ?? "") >= from);
      const wanted = Object.values(state.wanted ?? {}).filter(entry => String(entry?.at ?? "") >= from);
      bucket.people_weighed_for += weighed.length > 0 ? 1 : 0;
      bucket.posts_weighed += weighed.length;
      bucket.people_answered += answers.length > 0 ? 1 : 0;
      for (const entry of answers) if (entry.answer in bucket) bucket[entry.answer] += 1;
      bucket.wanted_post_address += wanted.filter(entry => entry.from === "post").length;
      bucket.wanted_found_address += wanted.filter(entry => entry.from === "elsewhere").length;
      for (const entry of wanted) {
        if (!entry.guest) continue;
        const mails = (await threadOf(entry.guest)).filter(mail => mail.at >= entry.at), kind = entry.from === "post" ? "post" : "found";
        const written = mails.find(mail => mail.from === "harper" && mail.delivery !== "failed");
        if (!written) { if (mails.some(mail => mail.from === "harper")) bucket.not_delivered += 1; continue; }
        bucket[`written_${kind}_address`] += 1;
        if (mails.some(mail => mail.from === "guest" && mail.at >= written.at)) bucket[`answered_${kind}_address`] += 1;
      }
    }
  }
  return { as_of: now.toISOString(), days, recent, all };
}

/** Names an earlier default run started from. What `runId` itself took is left out, so the run reads the same list when it is built again. */
export function weighedBefore(state: FoundState, runId: string): string[] {
  return Object.entries(state.weighed).filter(([, entry]) => entry?.run !== runId).map(([name]) => name);
}

/**
 * Where each found/ ref stands with the person, for the page and the categories: waiting while the post is open and
 * they have not answered, answered at the time they did. One that closed unanswered is in neither, like anything else
 * that is gone from the page.
 */
export async function foundStandings(admin: TalentAdminClient, store: ConnectionStore, personId: string, refs: readonly string[], now: Date = new Date()) {
  const names = [...new Set(refs.flatMap(ref => (isFoundPath(ref) ? foundNameOf(ref) ?? [] : [])))];
  const waiting = new Map<string, FoundWork>(), answered = new Map<string, string>();
  if (!names.length) return { waiting, answered };
  const [{ answers }, open] = await Promise.all([foundState(store, personId), foundByNames(admin, names, now)]);
  for (const name of names) if (answers[name]) answered.set(foundPath(name), answers[name].at);
  for (const item of open) if (!answers[item.name]) waiting.set(foundPath(item.name), item);
  return { waiting, answered };
}

/** The person deleted their account. */
export async function deleteFoundState(store: ConnectionStore, personId: string): Promise<void> {
  const { handed } = await foundState(store, personId);
  await Promise.all(Object.keys(handed ?? {}).map(name => store.deleteFile(`${shownFolder(name)}${personId}`)));
  await store.deleteFile(stateFile(personId));
}
