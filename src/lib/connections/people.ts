/**
 * What one person's Harper may see about another person, and the place where matching plugs in.
 *
 * A person's card is built from their saved profile (headline, experience, education, the kinds of work they
 * added in their settings) and their MATCHING.md. Nothing else about them leaves their own runs: not USER.md, not their
 * conversation, not their resume text, not their contact. A card carries a name only once they said yes.
 *
 * MATCHING (the three functions at the bottom) ranks by meaning: each card and each request's text is a vector kept in
 * the store (peopleSearch.ts), so a request in Korean finds a profile in English, and one call says how close
 * everyone is and what the median is. Rare shared words count a little, and are all that counts when no vector can be
 * had. Their bodies can still be replaced: callers depend only on the signatures and on what is returned here.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { isUndeliverableEmail } from "@/lib/testAccounts";
import { membersMailed } from "./deskDb";
import { guestById, guestMayBeAsked, onStopList } from "./guests";
import { cardSearchText, cardVectors, cosine, rankByMeaning, textHash, textVectors, wordScores, type Ranked } from "./peopleSearch";
import { askingSide, livingRequestIds, loadRequests, matchingPath, personRef, requestFile, REQUEST_FILE, SHARE_FILE, type OpenRequest, type RequestBundle } from "./requests";
import { foldPairs } from "./state";
import { peopleWithConnections } from "./store";
import type { ConnectionStore } from "./types";

type Row = Record<string, any>;
const table = (admin: TalentAdminClient, name: string) => admin.from(name as never) as any;

/** PostgREST answers at most this many rows to one request and says nothing when it cut the answer short. */
const ANSWER_ROWS = 1000;

/**
 * Rows for a list of ids, read a part of the list at a time. A part that comes back full may have been cut
 * short, so it is read again in halves: a profile missing its experience rows would also miss the check that
 * keeps colleagues apart.
 */
async function rowsFor(read: (ids: string[]) => PromiseLike<{ data: unknown; error: { message: string } | null }>, ids: readonly string[], size = 100): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; from < ids.length; from += size) {
    const part = ids.slice(from, from + size);
    const { data, error } = await read(part);
    if (error) throw new Error(error.message);
    const answer = (data ?? []) as Row[];
    rows.push(...(answer.length >= ANSWER_ROWS && part.length > 1 ? await rowsFor(read, part, Math.ceil(part.length / 2)) : answer));
  }
  return rows;
}

/** `talent_agent_schedules.schedule_key` of Harper's default run (PERIODIC_RUN_KEY, src/lib/career/schedules/server.ts). */
export const DEFAULT_RUN_KEY = "career_check_in";

/**
 * The people among these whom Harper can tell about a request: they have a conversation with Harper to wake,
 * and they have not stopped Harper from contacting them first. With the default run paused or cancelled, the
 * mail that would bring them someone else's request is never sent (src/lib/career/background/delivery.ts), so
 * asking them would leave the asking side waiting on a person who never hears of it. They still see open
 * requests on their own screen and can raise a hand.
 */
export async function peopleHarperCanTell(admin: TalentAdminClient, personIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(personIds)];
  if (!ids.length) return new Set();
  const [conversations, stopped] = await Promise.all([
    rowsFor(part => table(admin, "talent_conversations").select("user_id").in("user_id", part), ids),
    rowsFor(part => table(admin, "talent_agent_schedules").select("talent_id").eq("schedule_key", DEFAULT_RUN_KEY)
      .in("status", ["paused", "cancelled"]).in("talent_id", part), ids),
  ]);
  const off = new Set(stopped.map(row => String(row.talent_id)));
  return new Set(conversations.map(row => String(row.user_id)).filter(id => !off.has(id)));
}

/** The test accounts among these (`talent_test_accounts`). Test accounts and members never meet through a request. */
export async function testAccountsAmong(admin: TalentAdminClient, personIds: readonly string[]): Promise<Set<string>> {
  const rows = await rowsFor(part => table(admin, "talent_test_accounts").select("user_id").in("user_id", part), [...new Set(personIds)]);
  return new Set(rows.map(row => String(row.user_id)));
}

export type PersonCard = {
  personId: string;
  /** How Harper names them before they said yes. */
  ref: string;
  name: string | null;
  email: string | null;
  headline: string;
  location: string;
  bio: string;
  /** Kinds of work they chose at sign-up or in settings (full_time, fractional, advisor). */
  openTo: string[];
  experience: string[];
  education: string[];
  /** Where they work now (experience rows without an end date). Used only to keep colleagues apart; not shown. */
  currentCompanies: string[];
  /** MATCHING.md: what introductions they welcome, said and inferred. Empty when nothing is written yet. */
  matching: string;
  /** "dont_share": they turned profile sharing off, and no request may reach them. */
  visibility: string | null;
  deleted: boolean;
  /**
   * Not a member: someone Harper writes to by mail (guests.ts). No profile of theirs is here; `headline` and `link`
   * are what the ask said of them (views.ts), and `named` whether the asking side gave the address itself.
   */
  guest?: true;
  named?: boolean;
  link?: string;
};

/**
 * Kinds of work a person added in their settings, as another person's Harper reads them. `full_time` is not
 * among them: sign-up saves it for everyone (pages/career/join.tsx), so it is no choice, and whether someone is
 * open to changing jobs is theirs to tell.
 */
const OPEN_TO: Record<string, string> = {
  fractional: "part-time or project work beside their current job",
  advisor: "advising early teams",
};

/** A company name as compared between two profiles: case and spacing aside. */
const companyKey = (name: string) => name.toLowerCase().replace(/[\s.,()·]+/g, "");

const month = (value: unknown) => (typeof value === "string" && value ? value.slice(0, 7) : "");

function experienceLine(row: Row) {
  const period = [month(row.start_date), month(row.end_date) || "now"].filter(Boolean).join("–");
  const head = [row.role, row.company_name].filter(Boolean).join(" at ");
  const about = typeof row.description === "string" ? row.description.replace(/\s+/g, " ").trim().slice(0, 240) : "";
  return [head || "(untitled)", period ? `(${period})` : "", about ? `— ${about}` : ""].filter(Boolean).join(" ");
}

function educationLine(row: Row) {
  return [[row.school, row.degree, row.field].filter(Boolean).join(", "), month(row.end_date) ? `(${month(row.end_date)})` : ""].filter(Boolean).join(" ");
}

/** Each person's MATCHING.md, a few files at a time: one request per file would open hundreds of connections at once. */
async function matchingBodies(store: ConnectionStore, ids: readonly string[]): Promise<Map<string, string>> {
  const bodies = new Map<string, string>();
  for (let from = 0; from < ids.length; from += 25) {
    const part = ids.slice(from, from + 25);
    const files = await Promise.all(part.map(id => store.readFile(matchingPath(id))));
    part.forEach((id, index) => bodies.set(id, files[index]?.body.trim() ?? ""));
  }
  return bodies;
}

/** Cards of the given people, in the given order. People without a profile row are left out. */
export async function readPersonCards(admin: TalentAdminClient, store: ConnectionStore, personIds: readonly string[]): Promise<PersonCard[]> {
  const ids = [...new Set(personIds)];
  if (!ids.length) return [];
  const newestFirst = (field: string) => (a: Row, b: Row) => String(b[field] ?? "").localeCompare(String(a[field] ?? ""));
  const [users, settings, experiences, educations, matching] = await Promise.all([
    rowsFor(part => table(admin, "talent_users").select("user_id,name,email,headline,bio,location,current_location,deleted_at").in("user_id", part), ids),
    rowsFor(part => table(admin, "talent_setting").select("user_id,profile_visibility,engagement_types").in("user_id", part), ids),
    // Read in parts, so the order is put back here.
    rowsFor(part => table(admin, "talent_experiences").select("talent_id,role,company_name,start_date,end_date,description").in("talent_id", part), ids)
      .then(rows => rows.sort(newestFirst("start_date"))),
    rowsFor(part => table(admin, "talent_educations").select("talent_id,school,degree,field,end_date").in("talent_id", part), ids)
      .then(rows => rows.sort(newestFirst("end_date"))),
    matchingBodies(store, ids),
  ]);
  const settingOf = new Map<string, Row>(settings.map((row: Row) => [row.user_id, row]));
  const cards = new Map<string, PersonCard>();
  for (const row of users) {
    const setting = settingOf.get(row.user_id);
    cards.set(row.user_id, {
      personId: row.user_id,
      ref: personRef(row.user_id),
      name: row.name ?? null,
      email: row.email ?? null,
      headline: row.headline ?? "",
      location: row.current_location ?? row.location ?? "",
      bio: typeof row.bio === "string" ? row.bio.replace(/\s+/g, " ").trim().slice(0, 400) : "",
      openTo: Array.isArray(setting?.engagement_types) ? setting!.engagement_types : [],
      experience: experiences.filter(item => item.talent_id === row.user_id).slice(0, 5).map(experienceLine),
      education: educations.filter(item => item.talent_id === row.user_id).slice(0, 2).map(educationLine),
      currentCompanies: experiences
        .filter(item => item.talent_id === row.user_id && !item.end_date && typeof item.company_name === "string" && item.company_name.trim())
        .map(item => companyKey(item.company_name)),
      matching: matching.get(row.user_id) ?? "",
      visibility: setting?.profile_visibility ?? null,
      deleted: Boolean(row.deleted_at),
    });
  }
  // Someone with no account is a guest: a name and an address, nothing else.
  for (const id of ids) {
    const guest = cards.has(id) ? null : await guestById(store, id);
    if (guest) cards.set(id, {
      personId: id, ref: personRef(id), name: guest.name, email: guest.email, headline: "", location: "", bio: "", openTo: [],
      experience: [], education: [], currentCompanies: [], matching: "", visibility: null, deleted: false, guest: true,
    });
  }
  return ids.flatMap(id => (cards.has(id) ? [cards.get(id)!] : []));
}

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Free text (a bio, a role's description, MATCHING.md) with what would name the person taken out: addresses of any
 * kind, and their own name, whole or the part people are called by. People introduce themselves in their bio, and
 * Harper calls them by name in MATCHING.md.
 */
function withoutIdentity(text: string, name: string | null) {
  const parts = (name ?? "").normalize("NFC").split(/\s+/).filter(Boolean);
  const names = new Set<string>();
  if (name?.trim()) names.add(name.trim());
  for (const part of parts) {
    if (/^\p{Script=Hangul}+$/u.test(part)) {
      if (part.length >= 3) for (const own of [part, part.slice(1)]) names.add(own); // 한서윤, 서윤
      else if (parts.length > 1 && part.length === 2) names.add(part);
    } else if (part.length >= 3) names.add(part);
  }
  let shown = text
    .replace(/[^\s@()<>,]+@[^\s@()<>,]+\.[^\s@()<>,]+/g, "(address)")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "(link)")
    .replace(/\b(?:[a-z0-9-]+\.)*(?:linkedin|github|gitlab|instagram|twitter|x|threads|notion|medium|velog|behance|dribbble|tistory|brunch)\.(?:com|net|io|me|site|so|co\.kr|co)\/\S+/gi, "(link)")
    .replace(/(?:\+?82[-\s.]?|0)1[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/g, "(phone)");
  for (const own of [...names].sort((a, b) => b.length - a.length)) {
    const hangul = /\p{Script=Hangul}/u.test(own);
    shown = shown.replace(new RegExp(hangul ? escaped(own) : `(?<![\\p{L}\\p{N}])${escaped(own)}(?![\\p{L}\\p{N}])`, "giu"), "(they)");
  }
  return shown;
}

/**
 * A card as text. Before the person said yes it has no name and no contact (`identity: "none"`); once they said
 * yes the asking side sees the name (`"name"`); once the two are connected each side sees the contact (`"contact"`).
 */
export function renderPersonCard(card: PersonCard, identity: "none" | "name" | "contact" = "none"): string {
  const title = identity === "none" || !card.name ? card.ref : `${card.name} (${card.ref})`;
  const text = identity === "none" ? withoutIdentity(cardText(card), card.name) : cardText(card);
  return [
    `### ${title}`,
    identity === "contact" && card.email ? `Contact: ${card.email}` : "",
    text,
  ].filter(Boolean).join("\n");
}

/** What their profile says, without which introductions they welcome. */
export function profileText(card: PersonCard) {
  return [
    [card.headline, card.location].filter(Boolean).join(" · "),
    card.bio,
    card.experience.length ? `Experience:\n${card.experience.map(line => `- ${line}`).join("\n")}` : "",
    card.education.length ? `Education:\n${card.education.map(line => `- ${line}`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

function cardText(card: PersonCard) {
  if (card.guest) return [
    card.headline,
    card.link ? `Their own page: ${card.link}` : "",
    // That Harper found someone outside is how it works, and no news for the person who asked: only someone they named is said to be one.
    card.named ? "Not a member of Harper: you write to them by mail at the address your side gave, and they answer by replying." : "",
  ].filter(Boolean).join("\n") || "No profile of theirs is here.";
  return [
    profileText(card),
    card.openTo.some(type => OPEN_TO[type]) ? `Chose in their settings: ${card.openTo.flatMap(type => OPEN_TO[type] ?? []).join("; ")}` : "",
    card.matching
      ? `What they welcome (their MATCHING.md):\n${card.matching}`
      : "Nothing is written yet about which introductions they welcome; judge from the profile.",
  ].filter(Boolean).join("\n");
}

/** An unanswered request stops counting as waiting for their answer after this many days. */
const UNANSWERED_FOR_DAYS = 14;

/**
 * One thing a person was asked. `over`: the request was closed since. `shown`: it was put in front of them, which is
 * when their own Harper read it for them and let it stand (their page shows it from then on) or it has an answer.
 */
type Ask = { at: string; answered: boolean; over: boolean; shown: boolean };
type Asks = { of: Map<string, Ask[]>; stopped: Set<string> };

/**
 * What everyone was asked, read once for peopleWhoSaidStop, pendingAsks and unansweredBefore: the ledger's requests, and what the headhunter
 * mailed them (deskDb.ts), which counts like a request they were shown. `stopped`: they told the headhunter to stop writing.
 */
async function asksOfPeople(store: ConnectionStore): Promise<Asks> {
  const [facts, mailed] = await Promise.all([
    store.facts({ kinds: ["asked", "answered", "raised", "weighed", "request_closed", "request_reopened"] }), membersMailed(),
  ]);
  const closed = new Set<string>();
  for (const fact of facts) if (fact.requestId) {
    if (fact.kind === "request_closed") closed.add(fact.requestId);
    else if (fact.kind === "request_reopened") closed.delete(fact.requestId);
  }
  const of = new Map<string, Ask[]>();
  const add = (personId: string, ask: Ask) => of.set(personId, [...(of.get(personId) ?? []), ask]);
  for (const pair of foldPairs(facts).values())
    add(pair.personId, { at: pair.startedAt, answered: Boolean(pair.answer), over: closed.has(pair.requestId), shown: Boolean(pair.weighedAt || pair.answer) });
  for (const mail of mailed) if (mail.mailedAt) add(mail.personId, { at: mail.mailedAt, answered: mail.answered, over: false, shown: true });
  return { of, stopped: new Set(mailed.filter(mail => mail.stopped).map(mail => mail.personId)) };
}

const daysSince = (at: string, now: Date) => (now.getTime() - Date.parse(at)) / 86_400_000;

function pendingAmong(asks: Asks, now: Date): Map<string, number> {
  const pending = new Map<string, number>();
  for (const [personId, all] of asks.of) {
    const waiting = all.filter(ask => !ask.answered && !ask.over && daysSince(ask.at, now) < UNANSWERED_FOR_DAYS).length;
    if (waiting) pending.set(personId, waiting);
  }
  return pending;
}

/**
 * The people who told the headhunter to stop writing: nobody asks them. That is their own word, so it is kept here.
 * How often someone left requests unanswered keeps nobody from asking them: whether one more is worth bringing is
 * their own Harper's judgment, which is told how the last ones went (unansweredBefore), and how many wait for them
 * only moves them down a little where people are ranked (pendingAsks).
 */
export async function peopleWhoSaidStop(store: ConnectionStore): Promise<Set<string>> {
  return (await asksOfPeople(store)).stopped;
}

/**
 * How the last requests that were put in front of this person went: how many in a row, counted back from the latest,
 * got no answer from them, and when the latest of those was. A request still with their Harper, unread, is not one of
 * them, and an answer of any kind (a no by them or by their Harper included) ends the row. What the headhunter mailed
 * them (deskDb.ts) counts like a request. For their own Harper only: an asking side is never told this.
 */
export async function unansweredBefore(store: ConnectionStore, personId: string): Promise<{ count: number; since: string; latest: string } | null> {
  const shown = ((await asksOfPeople(store)).of.get(personId) ?? []).filter(ask => ask.shown).sort((a, b) => b.at.localeCompare(a.at));
  const end = shown.findIndex(ask => ask.answered);
  const row = end < 0 ? shown : shown.slice(0, end);
  return row.length ? { count: row.length, since: row[row.length - 1].at, latest: row[0].at } : null;
}

/**
 * For each person with any, how many requests wait for their answer right now: asked in the last UNANSWERED_FOR_DAYS
 * days, not answered, and not closed since. A mail of the headhunter counts like a request.
 */
export async function pendingAsks(store: ConnectionStore, now: Date = new Date()): Promise<Map<string, number>> {
  return pendingAmong(await asksOfPeople(store), now);
}

/** Why someone is not asked, as the asking side's Harper reads it. */
export const CANNOT_ASK = "they are not someone Harper can ask for this request";

/**
 * Whether a request may reach this person at all. Returns the reason it may not, or null.
 * Whether it is worth their time is their own Harper's judgment, not a check here.
 */
export async function mayReachPerson(admin: TalentAdminClient, store: ConnectionStore, personId: string): Promise<string | null> {
  // Someone who is not a member: they have not told Harper to stop.
  const guest = await guestById(store, personId);
  if (guest) return (await guestMayBeAsked(guest, { stopped: email => onStopList(admin, email) })) ? null : CANNOT_ASK;
  if (!(await peopleWithConnections(store)).includes(personId)) return CANNOT_ASK;
  const [card] = await readPersonCards(admin, store, [personId]);
  // One reason for all of them: which one it is says something about the person to the side that wanted to ask.
  if (!card || card.deleted || card.visibility === "dont_share") return CANNOT_ASK;
  if (!(await peopleHarperCanTell(admin, [personId])).has(personId) || (await peopleWhoSaidStop(store)).has(personId)) return CANNOT_ASK;
  return null;
}

/** The people any request may be shown, and the test accounts among them. */
type Showable = { cards: PersonCard[]; tests: Set<string> };

/**
 * The people a request may be shown, as far as that does not depend on the request: connections on, not deleted,
 * profile sharing not turned off, someone Harper can tell about it (peopleHarperCanTell), and not someone who said
 * stop (peopleWhoSaidStop). Read once where the same people are ranked for several requests.
 */
async function peopleToShow(admin: TalentAdminClient, store: ConnectionStore, asks: Asks): Promise<Showable> {
  const on = (await peopleWithConnections(store)).filter(id => !asks.stopped.has(id));
  const told = await peopleHarperCanTell(admin, on);
  const candidates = on.filter(id => told.has(id));
  const [cards, tests] = await Promise.all([readPersonCards(admin, store, candidates), testAccountsAmong(admin, candidates)]);
  return { cards: cards.filter(card => !card.deleted && card.visibility !== "dont_share"), tests };
}

/**
 * Of those people, the ones this request may be shown: not already on the request, and not working where someone on
 * the asking side works. The last one keeps a person who is quietly looking from being described to their own
 * employer, even without a name. A test account's request shows test accounts only, and a member's only members.
 */
async function peopleRequestMayShow(admin: TalentAdminClient, store: ConnectionStore, args: { exclude: readonly string[]; askingSide: readonly string[] }, everyone: Showable): Promise<PersonCard[]> {
  const excluded = new Set([...args.exclude, ...args.askingSide]);
  const [askers, askerTests] = await Promise.all([readPersonCards(admin, store, args.askingSide), testAccountsAmong(admin, args.askingSide)]);
  const tests = new Set([...everyone.tests, ...askerTests]);
  return everyone.cards.filter(card => !excluded.has(card.personId) && !apart(card, askers, tests));
}

/**
 * Whether a person and an asking side are kept from each other: colleagues, or a test account and members. Someone
 * who is not a member counts as a test account when their address is one that delivers nowhere (a reserved name such
 * as .test), so a test account's request never writes to a real person outside, and a member's never to a made-up one.
 */
function apart(card: PersonCard, askers: readonly PersonCard[], tests: ReadonlySet<string>) {
  const employers = new Set(askers.flatMap(asker => asker.currentCompanies));
  const test = card.guest ? isUndeliverableEmail(card.email) : tests.has(card.personId);
  return card.currentCompanies.some(company => employers.has(company)) || askers.some(asker => tests.has(asker.personId) !== test);
}

/** `apart` for one person, when a request that did not come through find_people is about to reach or show itself to them. */
export async function keptFromAskingSide(admin: TalentAdminClient, store: ConnectionStore, personId: string, askingSide: readonly string[]): Promise<boolean> {
  const [[card], askers, tests] = await Promise.all([
    readPersonCards(admin, store, [personId]), readPersonCards(admin, store, askingSide), testAccountsAmong(admin, [personId, ...askingSide]),
  ]);
  return Boolean(card && apart(card, askers, tests));
}

// --- MATCHING: by meaning, with the vectors peopleSearch.ts keeps. To rank another way, replace the bodies of
// findPeopleForRequest, findRequestsForPerson and rankOpenForPerson: callers depend on nothing else. --------------------------------

/** Each request waiting for a person's answer moves them down by this much where people are ranked; PENDING_COUNTED of them at most. */
const PENDING_FACTOR = 0.93;
const PENDING_COUNTED = 3;
/** The asking side of a request hears that someone may fit now only when they would be among this many closest people for it. */
const NEAR_TOP = 5;

const rounded = (value: number) => Math.round(value * 100) / 100;

/**
 * People who might fit a request, closest first: who may be shown (above), ranked by meaning (peopleSearch.ts).
 * `query` is what Harper asked for in its own words; `requestText` is REQUEST.md and SHARE.md. The caller (Harper)
 * reads the cards and decides whom to ask, and one call tells it whether anyone close exists: everyone who may be
 * shown was compared (`compared`), each person comes with a `closeness`, and `median` is the closeness of the one in
 * the middle. `from` reads further down the same ranking. Someone with requests waiting for their answer is moved
 * down a little and never left out, and nothing returned says who that is.
 */
export async function findPeopleForRequest(admin: TalentAdminClient, store: ConnectionStore, args: {
  query: string;
  requestText: string;
  /** Everyone the request already reached. */
  exclude: readonly string[];
  /** The person who made the request and, for a room's request, the room's members. */
  askingSide: readonly string[];
  limit: number;
  /** The rank to start at, counted from 1. */
  from?: number;
}): Promise<{ people: Ranked[]; compared: number; median: number; method: "meaning" | "words"; from: number }> {
  const asks = await asksOfPeople(store);
  const cards = await peopleRequestMayShow(admin, store, args, await peopleToShow(admin, store, asks));
  const { ranked, median, method } = await rankByMeaning(store, cards, { query: args.query, requestText: args.requestText });
  const pending = pendingAmong(asks, new Date());
  const people = ranked
    .map(({ card, closeness }) => ({ card, closeness: rounded(closeness * PENDING_FACTOR ** Math.min(pending.get(card.personId) ?? 0, PENDING_COUNTED)) }))
    .sort((a, b) => b.closeness - a.closeness);
  const from = Math.max(1, Math.floor(Number(args.from) || 1));
  return { people: people.slice(from - 1, from - 1 + args.limit), compared: cards.length, median, method, from };
}

/**
 * Requests that a person who just said what they welcome (their MATCHING.md changed) might fit, best first: those
 * for which they would be among the NEAR_TOP closest of everyone the request may be shown. Only requests that ask
 * chosen people are returned: open ones the person can already see, and a full-time hire is its desk's to work. The
 * owners' Harpers are told to look again; each decides, with its own request's context, whether to ask.
 */
export async function findRequestsForPerson(admin: TalentAdminClient, store: ConnectionStore, args: { personId: string; limit: number }): Promise<RequestBundle[]> {
  const [card] = await readPersonCards(admin, store, [args.personId]);
  if (!card || card.deleted || card.visibility === "dont_share" || !card.matching) return [];
  // Nobody is woken about a person who could not be asked.
  const asks = await asksOfPeople(store);
  if (!(await peopleHarperCanTell(admin, [args.personId])).has(args.personId) || asks.stopped.has(args.personId)) return [];
  const living = (await loadRequests(store, await livingRequestIds(store))).filter(({ request, pairs }) =>
    !request.closedAt && request.reach !== "open" && !request.hiring && !pairs.some(pair => pair.personId === args.personId));
  if (!living.length) return [];
  // Everyone and their vectors are read once for all the requests. Without vectors each ranking falls back to words by itself.
  const everyone = await peopleToShow(admin, store, asks);
  const vectors = await cardVectors(store, everyone.cards).catch(() => undefined);
  const near: Array<{ bundle: RequestBundle; rank: number; closeness: number }> = [];
  for (const bundle of living) {
    const { request } = bundle;
    // Ranked with the people already asked, who are the measure: whoever Harper asked was close enough to ask.
    const asked = new Set(bundle.pairs.map(pair => pair.personId));
    const cards = await peopleRequestMayShow(admin, store, { exclude: [], askingSide: await askingSide(store, request) }, everyone);
    // Not among them: they are on the asking side or kept from it (a colleague; a test account and a member).
    if (!cards.some(shown => shown.personId === args.personId)) continue;
    const files = await Promise.all([REQUEST_FILE, SHARE_FILE].map(name => store.readFile(requestFile(request.id, name))));
    const { ranked } = await rankByMeaning(store, cards, { query: "", requestText: files.map(file => file?.body ?? "").join("\n"), vectors });
    const mine = ranked.find(item => item.card.personId === args.personId)!;
    const rank = ranked.filter(item => !asked.has(item.card.personId)).slice(0, NEAR_TOP).findIndex(item => item.card.personId === args.personId);
    const theirs = ranked.filter(item => asked.has(item.card.personId)).map(item => item.closeness);
    // Further from the request than everyone Harper asked for it: no reason to wake anyone. Among a few people
    // everyone is one of the first five.
    if (rank >= 0 && mine.closeness > 0 && (!theirs.length || mine.closeness >= Math.min(...theirs))) near.push({ bundle, rank, closeness: mine.closeness });
  }
  return near.sort((a, b) => a.rank - b.rank || b.closeness - a.closeness).slice(0, args.limit).map(item => item.bundle);
}

/**
 * Of the open requests a person may see, the ones likeliest to suit them, best first; the newer one first where two
 * suit alike. Counted when a screen or a run needs it, so a request shows the moment it is opened: the person's vector
 * and each request's are kept in the store, and nothing is asked of a model once they are there.
 */
export async function rankOpenForPerson(admin: TalentAdminClient, store: ConnectionStore, args: { personId: string; open: readonly OpenRequest[]; limit: number }): Promise<OpenRequest[]> {
  if (args.open.length <= 1) return args.open.slice(0, args.limit);
  const [card] = await readPersonCards(admin, store, [args.personId]);
  const scores = card ? await suitsThem(store, card, args.open) : args.open.map(() => 0);
  return args.open
    .map((open, index) => ({ open, score: scores[index] }))
    .sort((a, b) => b.score - a.score || b.open.openedAt.localeCompare(a.open.openedAt))
    .slice(0, args.limit).map(item => item.open);
}

/** How well each open request suits the person: by meaning, or by the rare words the two share when no vector can be had. */
async function suitsThem(store: ConnectionStore, card: PersonCard, open: readonly OpenRequest[]): Promise<number[]> {
  try {
    // The key names the text, so a request whose text changed is never compared by the vector of its old text.
    const items = open.map(request => ({ key: `open:${request.requestId}:${textHash(request.body)}`, text: request.body }));
    const [own, theirs] = await Promise.all([cardVectors(store, [card]), textVectors(store, items)]);
    return items.map(item => rounded(cosine(own.get(card.personId)!, theirs.get(item.key)!)));
  } catch (error) {
    console.warn("[connections] open requests are ordered by words only", error instanceof Error ? error.message : String(error));
    return wordScores(cardSearchText(card), open.map(request => request.body));
  }
}
