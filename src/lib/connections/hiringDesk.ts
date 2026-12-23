/**
 * A full-time hire, worked by the two halves of one Harper (Hojin, 2026-12-22):
 *
 *   the asker's Harper    talks with the company: asks, answers, brings examples and people, hears what they make of them.
 *                         Everything the company reads or hears comes from that conversation.
 *   the desk              a search of the headhunter harness (harper_beta/headhunter/, Claude Code sessions): looks for
 *                         people, judges them, thinks about whom this company would like, writes to them.
 *
 * They read and write different stores, so this file carries what one has for the other. It is the whole seam.
 *
 *   to the desk      `syncDesk`. The company's own words, letter for letter with their time, from the turns in which a file of
 *                    the request changed or a decision was taken (`rememberWords`); REQUEST.md and SHARE.md as they stand,
 *                    with the lines that changed; and what happened on the request (the ledger's facts). Nothing of it is
 *                    summarised: a judgement about people rests on how the company said it, not on how it was retold.
 *   from the desk    `takeFromDesks`. SEARCH.md (what the desk has for the company, written to be read as it stands),
 *                    QUESTIONS.md (what it needs to know from them, for the asker's Harper alone), and people who are
 *                    members, whom their own Harper asks.
 *
 * Both directions can run again at any time: the desk's tables remember what already arrived (dedupe keys), and the scan
 * (connectionWakes.ts tickConnections) runs both, so what a broken connection held up arrives later.
 *
 * What stays apart, on purpose: the asker is never told where or how Harper looks, how many it wrote to or who said no. A
 * member who said yes is seen by the desk first; the asker sees them once the desk recommends them (`recommended`).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { deskDb, type DeskDb, type DeskQuery } from "./deskDb";
import { docChanges, SETTLE_MS } from "@/lib/headhunter/shared";
import { pagesOf } from "@/lib/headhunter/refs";
import { CANNOT_ASK, keptFromAskingSide, mayReachPerson, profileText, readPersonCards, type PersonCard } from "./people";
import {
  ConnectionError, FOUND_FILE, QUESTIONS_FILE, REQUEST_FILE, SHARE_FILE, askPeople, askingSide, loadRequest, loadRequests, passNote, requestFile,
  type RequestBundle, type Wake,
} from "./requests";
import { replaceFile, writeFound } from "./widerSearch";
import type { RequestState } from "./state";
import { StoreConflict, TURN_DOWNS, isTurnDown, type ConnectionStore, type Fact } from "./types";

type Row = Record<string, any>;

/** Where a request's files are listed: what this one is. The asker's Harper asks in its own words; the asker never sees it. */
export const QUESTIONS_FILE_IS = "What you still need to know from them to find the right people: each question with why it matters, what you take the answer to be now, and by when. For you alone. Read-only here.";

/** How the desk reads who wrote it. */
const THEIR_HARPER = "Harper, who talks with them";
const CHANNEL = "harper";

const nextId = async (query: DeskQuery, prefix: string) => `${prefix}${(await query("select nextval('public.headhunter_seq')::text as n"))[0].n}`;

// --- the company's own words ---------------------------------------------------------------------------------------

/** Where a turn's words are: the message that started it in a person's conversation, or a room up to a moment. */
export type Said = { conversationId: string; messageId: number } | { roomId: string; at: string };
const wordsPath = (requestId: string) => `words/${requestId}`;

/**
 * A turn in which this request changed: what was said in that sitting since the request was made goes to the desk with
 * the change (`readWords`). Kept from the request's first line on, because what they said before they agreed to the fee
 * is most of what the desk starts from. What they said before there was a request, and another day's talk in which the
 * request isn't touched, stays where it is; one conversation can hold the asker's own job search too.
 */
export async function rememberWords(store: ConnectionStore, requestId: string, turn: Said): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const file = await store.readFile(wordsPath(requestId));
    const turns = file ? JSON.parse(file.body) as Said[] : [];
    const same = (one: Said) => "roomId" in one ? "roomId" in turn && one.roomId === turn.roomId : "messageId" in turn && one.messageId === turn.messageId;
    if ("messageId" in turn && turns.some(same)) return;
    try {
      await store.writeFile(wordsPath(requestId), JSON.stringify([...turns.filter(one => !same(one)), turn]), file?.revision ?? null, null);
      return;
    } catch (error) {
      if (!(error instanceof StoreConflict)) throw error;
    }
  }
}

/** The turn a file write or a tool call belongs to, when the asking side's own words stand behind it. */
export function turnOf(context: { conversationId?: string; userMessageId?: number | string | null; memberPresent?: boolean } | undefined, request: Pick<RequestState, "home">): Said | undefined {
  if (context?.memberPresent && request.home.kind === "room") return { roomId: request.home.id, at: new Date().toISOString() };
  const messageId = Number(context?.userMessageId);
  return context?.conversationId && messageId > 0 ? { conversationId: context.conversationId, messageId } : undefined;
}

type Word = { key: string; at: string; harper: boolean; who: string | null; text: string };

/**
 * How long a pause still belongs to one sitting. A turn that changed the request is rarely the only one about it: they
 * give the pay in one message and Harper writes it down after the next, or they say how they want to be kept informed
 * and nothing is written at all. In a world run (2026-12-23) three of a founder's seven messages about the hire never
 * reached the desk that way, the pay among them. So once there is a request, the desk gets the sitting, not the turn.
 */
const SITTING_MS = 30 * 60_000;

/**
 * What was said in the sittings of those turns, oldest first, Harper's words and theirs. Back from the turn as far as
 * the request reaches: everything since it was made, then the message that made it with what Harper had said just before.
 */
async function readWords(admin: TalentAdminClient, store: ConnectionStore, request: RequestState): Promise<Word[]> {
  const file = await store.readFile(wordsPath(request.id));
  const words = new Map<string, Word>();
  for (const turn of file ? JSON.parse(file.body) as Said[] : []) {
    if ("roomId" in turn) {
      // A room is about what its members do together, so all of it since the request was made is about the hire's team.
      const from = Date.parse(request.madeAt) - 3_600_000;
      for (const message of await store.roomMessages(turn.roomId, { limit: 400 }))
        if (Date.parse(message.at) >= from && Date.parse(message.at) <= Date.parse(turn.at) + 600_000)
          words.set(`room:${message.id}`, { key: `room:${message.id}`, at: message.at, harper: !message.authorId, who: message.authorId, text: message.body });
      continue;
    }
    const rows = async (build: (query: any) => any) => {
      const { data, error } = await build((admin as any).from("talent_messages").select("id,role,content,created_at,user_id").eq("conversation_id", turn.conversationId)).limit(40);
      if (error) throw new Error(error.message);
      return (data ?? []) as Row[];
    };
    const [before, after] = await Promise.all([
      rows(query => query.lte("id", turn.messageId).order("id", { ascending: false })),
      rows(query => query.gt("id", turn.messageId).order("id", { ascending: true })),
    ]);
    const made = Date.parse(request.madeAt);
    const sitting = (list: Row[]) => {
      const kept: Row[] = [];
      let last = Date.parse(before[0]?.created_at ?? "");
      for (const row of list) {
        const at = Date.parse(row.created_at);
        if (Math.abs(at - last) > SITTING_MS) break;
        kept.push(row);
        last = at;
      }
      return kept;
    };
    const earlier: Row[] = [];
    for (const row of sitting(before)) {
      earlier.push(row);
      // Before the request there is only the message it was made from, and Harper's words that message answered.
      if (Date.parse(row.created_at) < made && row.role !== "user") break;
    }
    // It ends on Harper's words: a message of theirs still being answered goes with its reply, next time.
    const later = sitting(after);
    while (later.length && later[later.length - 1].role === "user") later.pop();
    for (const row of [...earlier.reverse(), ...later])
      if (String(row.content ?? "").trim())
        words.set(`chat:${row.id}`, { key: `chat:${row.id}`, at: new Date(row.created_at).toISOString(), harper: row.role !== "user", who: row.role === "user" ? String(row.user_id) : null, text: String(row.content).trim() });
  }
  return [...words.values()].sort((a, b) => a.at.localeCompare(b.at));
}

// --- to the desk ---------------------------------------------------------------------------------------------------

/** One thing for the desk: a line in its conversation with the company and, with `event`, a reason to wake. */
type Item = {
  key: string; at: string; dir: "in" | "out"; who: string; text: string;
  event: "message" | "note" | null;
  /** Handed over at the desk's next wake without causing one. */
  quiet?: boolean;
  after?: (query: DeskQuery) => Promise<void>;
};

const slug = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** The profile a member is known by on a desk: their LinkedIn page when they gave one, and Harper's own id for them. */
async function memberRefs(admin: TalentAdminClient, personId: string): Promise<string[]> {
  const { data } = await (admin as any).from("talent_users").select("resume_links").eq("user_id", personId).maybeSingle();
  const page = ((data?.resume_links ?? []) as string[]).find(link => /linkedin\.com\/in\//i.test(link));
  return [...(page ? [page] : []), `talent:${personId}`];
}

/** The desk's record of a member and their link to the search, made when they are not on it yet. Returns the record's id. */
async function memberOnDesk(admin: TalentAdminClient, query: DeskQuery, searchId: string, card: PersonCard, at: string): Promise<string> {
  const refs = await memberRefs(admin, card.personId);
  const pages = pagesOf(refs);
  const [known] = await query(
    "select id from public.headhunter_people where talent_id = $1 or pages && $2::text[] or exists (select 1 from unnest(emails) e where lower(e) = lower($3)) order by (talent_id = $1) desc nulls last, created_at limit 1",
    [card.personId, pages, card.email ?? ""],
  );
  let id = known?.id as string | undefined;
  if (!id) {
    id = slug(pages[0]?.startsWith("linkedin.com/in/") ? pages[0].slice("linkedin.com/in/".length) : card.name ?? "") || await nextId(query, "p");
    while ((await query("select 1 from public.headhunter_people where id = $1", [id])).length) id = await nextId(query, `${id}-`);
    await query(
      "insert into public.headhunter_people (id, name, emails, refs, reply_token, talent_id, created_at, pages) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, card.name ?? card.ref, card.email ? [card.email] : [], refs, crypto.randomUUID().replace(/-/g, ""), card.personId, at, pages],
    );
  } else await query("update public.headhunter_people set talent_id = coalesce(talent_id, $2) where id = $1", [id, card.personId]);
  await query("insert into public.headhunter_links (search_id, person_id, opened_at) values ($1, $2, $3) on conflict do nothing", [searchId, id, at]);
  return id;
}

async function ledgerLine(query: DeskQuery, line: { at: string; search: string; person: string; kind: string; text: string }) {
  await query(
    `insert into public.headhunter_ledger (at, search_id, person_id, ref, name, kind, body)
     select $1, $2, p.id, coalesce(p.pages[1], p.id), p.name, $4, $5 from public.headhunter_people p where p.id = $3`,
    [line.at, line.search, line.person, line.kind, line.text],
  );
}

const quoted = (words: string) => (words.trim() ? ` They said: "${words.trim()}"` : "");

/** What a fact of the request is for the desk; null when the desk has nothing to learn from it. */
function itemOf(fact: Fact, on: { search: string; bundle: RequestBundle; card: PersonCard | undefined; place: (query: DeskQuery) => Promise<string>; admin: TalentAdminClient }): Item | null {
  const { search, bundle, card } = on;
  const base = { key: `fact:${fact.id}`, at: fact.at, dir: "in" as const, who: THEIR_HARPER, event: "note" as const };
  const pair = bundle.pairs.find(item => item.personId === fact.personId);
  const name = card?.name || card?.ref || "someone";
  if (fact.kind === "request_opened") return { ...base, quiet: true, text: "They opened the request: anyone on Harper can now read SHARE.md and raise a hand. Those people come to you first." };
  if (fact.kind === "request_narrowed") return { ...base, quiet: true, text: "The request is no longer open to everyone: only people who are asked know of it." };
  if (fact.kind === "request_closed") return { ...base, text: `They closed the request.${quoted(fact.body)} Nobody new is written to. The members who had said yes have been told; anyone else you are talking with hears of it from you.` };
  if (fact.kind === "request_reopened") return { ...base, text: "They opened the request again: go on looking." };
  if (!fact.personId || !pair || !card) return null;
  const yes = async (query: DeskQuery, words: string) => {
    const person = await on.place(query);
    await query("update public.headhunter_links set consent = $3 where search_id = $1 and person_id = $2", [search, person, JSON.stringify({ at: fact.at, agreed: `Said yes to what SHARE.md tells, and to the company learning who they are.${quoted(words)}`, named: true })]);
    await ledgerLine(query, { at: fact.at, search, person, kind: "wants_in", text: words.trim() || "Said yes; nothing more was said." });
  };
  if (fact.kind === "raised") return { ...base, text: `${name}, a member of Harper, raised a hand on this request.${quoted(fact.body)} The company has not been told of them. Their profile:\n\n${profileText(card)}`, after: query => yes(query, fact.body) };
  if (fact.kind === "answered") {
    if (fact.info.answer === "yes") return { ...base, text: `${name} said yes when their own Harper asked them: they want to meet the company, and it may learn who they are.${quoted(fact.body)} The company has not been told of them.`, after: query => yes(query, fact.body) };
    const why = isTurnDown(fact.info.reason) ? TURN_DOWNS[fact.info.reason] : "";
    const reason = fact.info.by === "harper" ? `Their own Harper turned it down for them without bringing it up.${fact.body.trim() ? ` Why: ${fact.body.trim()}` : ""}` : `${why ? `Why: ${why}.` : ""}${quoted(fact.body)}`;
    return {
      ...base, text: `${name} answered not now. ${reason} It stays inside Harper.`.replace(/\s+/g, " "),
      after: async query => {
        const person = await on.place(query);
        await query("update public.headhunter_links set consent = null where search_id = $1 and person_id = $2", [search, person]);
        await ledgerLine(query, { at: fact.at, search, person, kind: "turned_down", text: reason.trim() || "No reason given." });
      },
    };
  }
  if (fact.kind === "decided") {
    const meet = fact.info.decision === "meet";
    return {
      ...base, text: meet ? `The company decided to meet ${name}. The two are connected: each has the other's name and address. No meeting is set yet, and nothing was sent to either of them about it.` : `The company decided not to go ahead with ${name}, and they are being told.${quoted(fact.body)}`,
      after: async query => ledgerLine(query, { at: fact.at, search, person: await on.place(query), kind: meet ? "wants_to_meet" : "passed", text: fact.body.trim() || "Nothing more was said with it." }),
    };
  }
  if (fact.kind === "note" && fact.info.from === "person") return { ...base, text: `${name}'s side passed this on: "${fact.body.trim()}"` };
  return null;
}

/** What the desk reads first about a hire. The files themselves are in its folder. */
async function openingText(admin: TalentAdminClient, store: ConnectionStore, bundle: RequestBundle): Promise<string> {
  const { request, pairs } = bundle;
  const [askers, reached] = await Promise.all([
    readPersonCards(admin, store, await askingSide(store, request)),
    readPersonCards(admin, store, pairs.map(pair => pair.personId)),
  ]);
  const asker = askers.find(card => card.personId === request.madeBy);
  const others = askers.filter(card => card !== asker);
  return [
    `A full-time hire for ${request.hiring!.company}. ${asker?.name || "A member"} asked Harper for it on ${request.madeAt.slice(0, 10)} and agreed to the fee on ${request.hiring!.since.slice(0, 10)}${request.hiring!.fee ? `: ${request.hiring!.fee}` : ""}.`,
    "They talk with Harper in their own conversation. What was said there about this hire is under this note, word for word, and in thread.md; REQUEST.md is what Harper wrote down from it.",
    asker ? `Who asked:\n${profileText(asker)}` : "",
    others.length ? `Also on their side, in the room where it was asked: ${others.map(card => [card.name || card.ref, card.headline].filter(Boolean).join(", ")).join("; ")}.` : "",
    `Leave alone: anyone who works where they work${askers.some(card => card.currentCompanies.length) ? ` (${[...new Set(askers.flatMap(card => card.experience.filter(line => /[–(]now\)/.test(line)).map(line => line.replace(/^.* at /, "").replace(/ \(.*$/, ""))))].join(", ")})` : ""}, unless they say otherwise.`,
    reached.length ? `Members Harper had asked for it before, whose answers come to you: ${reached.map(card => card.name || card.ref).join(", ")}.` : "",
  ].filter(Boolean).join("\n\n");
}

/**
 * Brings the desk of a full-time hire up to date: opens it the first time, then hands over whatever it does not have yet.
 * Words and changes wake it five minutes after the last of them, as edits to a shared document do, so a conversation
 * that is still going on reaches it once and whole. False when there is no such request or no desk database here.
 */
export async function syncDesk(admin: TalentAdminClient, store: ConnectionStore, requestId: string, now: Date = new Date()): Promise<boolean> {
  const bundle = await loadRequest(store, requestId);
  if (!bundle?.request.hiring) return false;
  const db = await deskDb();
  if (!db) return false;
  const { request, pairs } = bundle;
  const [facts, words, cards, requestText, shareText] = await Promise.all([
    store.facts({ requestId }), readWords(admin, store, request),
    readPersonCards(admin, store, [...new Set([...await askingSide(store, request), ...pairs.map(pair => pair.personId)])]),
    store.readFile(requestFile(requestId, REQUEST_FILE)), store.readFile(requestFile(requestId, SHARE_FILE)),
  ]);
  const cardOf = new Map(cards.map(card => [card.personId, card]));
  const speaker = (word: Word) => {
    const name = word.who ? cardOf.get(word.who)?.name : null;
    return `${name || "Someone on their side"} (${request.hiring!.company})`;
  };

  await db.tx(async query => {
    await query("select pg_advisory_xact_lock(hashtext($1))", [`harper_request_${requestId}`]);
    let [search] = await query("select id from public.headhunter_searches where request_id = $1", [requestId]);
    const opened = !search;
    if (!search) {
      let id = slug(request.hiring!.company) || "search";
      if ((await query("select 1 from public.headhunter_searches where id = $1", [id])).length) id = await nextId(query, `${id}-`);
      const asker = cardOf.get(request.madeBy);
      await query(
        "insert into public.headhunter_searches (id, company, contacts, origin, reply_token, created_at, request_id) values ($1, $2, $3, 'request', $4, $5, $6)",
        [id, request.hiring!.company, JSON.stringify(asker?.email ? [{ name: asker.name ?? asker.email, email: asker.email }] : []), crypto.randomUUID().replace(/-/g, ""), now.toISOString(), requestId],
      );
      search = { id };
    }
    const desk = `searches/${search.id}`;
    // `at` is when it happened, which is what the desk reads beside it; when it is due is another matter (below).
    const news: Array<{ kind: "request" | "message" | "note"; from: string; text: string; quiet: boolean; messageId: string | null; at: string }> = [];

    if (opened) news.push({ kind: "request", from: `${cardOf.get(request.madeBy)?.name || "a member"} (${request.hiring!.company})`, text: await openingText(admin, store, bundle), quiet: false, messageId: null, at: request.hiring!.since });

    // What was said and what happened, in the order it did.
    const items: Item[] = [
      ...words.map((word): Item => ({ key: word.key, at: word.at, dir: word.harper ? "out" : "in", who: word.harper ? "them" : speaker(word), text: word.text, event: word.harper ? null : "message" })),
      ...facts.flatMap(fact => itemOf(fact, {
        admin, bundle, search: search.id, card: fact.personId ? cardOf.get(fact.personId) : undefined,
        place: query => memberOnDesk(admin, query, search.id, cardOf.get(fact.personId!)!, fact.at),
      }) ?? []),
    ].sort((a, b) => a.at.localeCompare(b.at));
    let spoke = false;
    let before: { text: string; id: string } | null = null;
    for (const item of items) {
      const id = await nextId(query, "m");
      const [row] = await query(
        `insert into public.headhunter_messages (id, ts, desk, dir, party, who, channel, body, delivery, dedupe_key, meta)
         values ($1, $2, $3, $4, 'client', $5, $6, $7, $8, $9, '{}') on conflict (dedupe_key) where dedupe_key is not null do nothing returning id`,
        [id, item.at, desk, item.dir, item.who, CHANNEL, item.text, item.dir === "out" ? "sent" : null, `${requestId}:${item.key}`],
      );
      if (!row) {
        // Handed over before. Harper's words before a new message of theirs are still what it answers.
        const [had] = item.dir === "out" ? await query("select id from public.headhunter_messages where dedupe_key = $1", [`${requestId}:${item.key}`]) : [];
        before = had ? { text: item.text, id: had.id } : null;
        continue;
      }
      await item.after?.(query);
      if (item.dir === "out") { before = { text: item.text, id }; continue; }
      // What they answered reads only beside what Harper had said to them.
      if (item.event === "message" && before) news.push({ kind: "note", from: THEIR_HARPER, text: `What Harper had said to them just before:\n\n${before.text}`, quiet: false, messageId: before.id, at: item.at });
      if (item.event === "message") { spoke = true; before = null; }
      if (item.event) news.push({ kind: item.event, from: item.who, text: item.text, quiet: Boolean(item.quiet), messageId: id, at: item.at });
    }

    // The files as they stand, for the desk to read, and what changed in them since it last had them.
    for (const [name, file] of [[REQUEST_FILE, requestText], [SHARE_FILE, shareText]] as const) {
      const path = `${desk}/${name}`;
      const body = file?.body.trim() ?? "";
      const [old] = await query("select body from public.headhunter_files where path = $1", [path]);
      if (!body || old?.body === body) continue;
      if (old) await query("insert into public.headhunter_file_history (path, body, replaced_at) values ($1, $2, $3)", [path, old.body, now.toISOString()]);
      await query("insert into public.headhunter_files (path, body, updated_at) values ($1, $2, $3) on conflict (path) do update set body = excluded.body, updated_at = excluded.updated_at, wake_id = null", [path, body, now.toISOString()]);
      const changes = old ? docChanges(old.body, body) : "";
      // SHARE.md is what people are told of the opening: once it is there, or says something else, the desk has something to act on.
      const told = name === SHARE_FILE ? " People are told of the opening from it, as it stands when they are written to." : "";
      if (changes) news.push({ kind: "note", from: THEIR_HARPER, text: `${name} changed.${told}\n\n${changes}`, quiet: !spoke && !told, messageId: null, at: file!.updatedAt });
      else if (!old && !opened) news.push({ kind: "note", from: THEIR_HARPER, text: `${name} is written.${told}`, quiet: !told, messageId: null, at: file!.updatedAt });
    }

    if (!news.length) return;
    const due = new Date(now.getTime() + SETTLE_MS).toISOString();
    // They are still talking: what waited for them to finish waits again, and the desk reads it all at once.
    if (spoke) await query("update public.headhunter_events set due_at = $2 where desk = $1 and status = 'pending' and due_at > $3 and kind in ('request', 'message', 'note') and created_at > $3::timestamptz - interval '1 hour'", [desk, due, now.toISOString()]);
    // In the order it happened: the desk reads them top to bottom.
    const order = new Map(news.map((item, index) => [item, index]));
    for (const item of [...news].sort((a, b) => a.at.localeCompare(b.at) || order.get(a)! - order.get(b)!))
      await query(
        "insert into public.headhunter_events (id, desk, due_at, kind, from_label, body, quiet, message_id, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        [await nextId(query, "e"), desk, due, item.kind, item.from, item.text, item.quiet, item.messageId, item.at],
      );
  });
  await forgetWords(store, requestId, words);
  return true;
}

/**
 * A turn is done once its sitting is over: until then the scan reads it again, and what they went on to say after the
 * last change to the request goes too. One whose reply isn't on record yet stays as well.
 */
async function forgetWords(store: ConnectionStore, requestId: string, words: readonly Word[]) {
  const file = await store.readFile(wordsPath(requestId));
  if (!file) return;
  const turns = JSON.parse(file.body) as Said[];
  const latest = Math.max(0, ...words.map(word => Date.parse(word.at)));
  const left = turns.filter(turn => {
    if ("roomId" in turn) return Date.now() - Date.parse(turn.at) < 600_000;
    if (!words.some(word => word.harper && Number(word.key.slice("chat:".length)) > turn.messageId)) return true;
    return Date.now() - latest < SITTING_MS;
  });
  if (left.length === turns.length) return;
  try {
    if (left.length) await store.writeFile(wordsPath(requestId), JSON.stringify(left), file.revision, null);
    else await store.deleteFile(wordsPath(requestId), file.revision);
  } catch (error) {
    if (!(error instanceof StoreConflict)) throw error; // A turn was added meanwhile; sending the others again changes nothing.
  }
}

/** Full-time hires the scan keeps in step with their desks: living ones, and ones closed in the last days. */
export async function hiringRequestIds(store: ConnectionStore, now: Date): Promise<string[]> {
  const ids = [...new Set((await store.facts({ kinds: ["fee_agreed"] })).flatMap(fact => (fact.requestId ? [fact.requestId] : [])))];
  return (await loadRequests(store, ids)).filter(({ request }) => !request.closedAt || now.getTime() - Date.parse(request.closedAt) < 7 * 86_400_000).map(({ request }) => request.id);
}

/** `syncDesk` that never fails its caller: the scan brings what could not go now. */
export async function keepDeskInStep(admin: TalentAdminClient, store: ConnectionStore, requestId: string): Promise<void> {
  try {
    await syncDesk(admin, store, requestId);
  } catch (error) {
    console.warn("[connections] the desk of a hire was not reached", { requestId, error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * A turn changed this request: its words are kept for the desk, and once there is one it hears of the change after the
 * turn is over, when Harper's reply is on record too (at once where nothing runs after the turn).
 */
export async function requestChanged(admin: TalentAdminClient, store: ConnectionStore, requestId: string, turn: { said?: Said; later?: (task: () => Promise<void>) => void }): Promise<void> {
  if (turn.said) await rememberWords(store, requestId, turn.said);
  if (!(await loadRequest(store, requestId))?.request.hiring) return;
  if (turn.later) turn.later(() => keepDeskInStep(admin, store, requestId));
  else await keepDeskInStep(admin, store, requestId);
}

// --- from the desk -------------------------------------------------------------------------------------------------

/**
 * What the desks left for people's Harpers since the last time: each is taken once, does what it is for, and returns whom
 * to wake. A message the team holds for review is not here yet; it comes once it is released.
 */
export async function takeFromDesks(admin: TalentAdminClient, store: ConnectionStore, now: Date = new Date()): Promise<Wake[]> {
  const db = await deskDb();
  if (!db) return [];
  const waiting = await db.query(
    `select m.id, m.desk, m.body, m.meta, m.ts, s.id as search_id, s.request_id from public.headhunter_messages m
       join public.headhunter_searches s on s.id = m.meta->>'search'
      where m.channel = $1 and m.dir = 'out' and m.delivery = 'queued' and s.request_id is not null order by m.ts, m.id`,
    [CHANNEL],
  );
  const wakes: Wake[] = [];
  for (const row of waiting) {
    const bundle = await loadRequest(store, String(row.request_id));
    if (!bundle) continue; // Another machine's store has it.
    const [mine] = await db.query("update public.headhunter_messages set delivery = 'sending', claimed_at = now() where id = $1 and delivery = 'queued' returning id", [row.id]);
    if (!mine) continue;
    try {
      const done = await takeOne(admin, store, db, row, bundle);
      await db.query("update public.headhunter_messages set delivery = $2, delivered_at = $3, delivery_detail = $4 where id = $1", [row.id, done.refused ? "failed" : "sent", done.refused ? null : now.toISOString(), done.refused ?? null]);
      if (done.tell) await tellDesk(db, done.tell.desk ?? String(row.desk), done.tell.text, now, Boolean(done.tell.quiet), done.tell.from);
      else if (done.refused) await tellDesk(db, String(row.desk), `Not passed on: ${done.refused}`, now, false);
      else if (row.meta?.releasedBy) await tellDesk(db, String(row.desk), `What you wrote on ${new Date(row.ts).toISOString().slice(0, 16).replace("T", " ")} UTC, which was held for review, was released and is with ${row.desk.startsWith("people/") ? "them" : "the Harper who talks with the company"}.`, now, true, "the Harper team");
      wakes.push(...done.wakes);
    } catch (error) {
      // Not this message's fault, or not known: it waits for the next scan.
      await db.query("update public.headhunter_messages set delivery = 'queued' where id = $1 and delivery = 'sending'", [row.id]);
      console.warn("[connections] a desk's message was not taken", { id: row.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return merged(wakes);
}

/** Found people and questions that arrived together are one thing to bring them. */
function merged(wakes: readonly Wake[]) {
  const found = new Set(wakes.filter(wake => wake.kind === "found_more").map(wake => wake.requestId));
  const seen = new Set<string>();
  return wakes.filter(wake => {
    if (wake.kind === "needs_answer" && found.has(wake.requestId)) return false;
    const key = `${wake.kind}:${wake.requestId}:${wake.personId}:${wake.otherId}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

type Taken = { wakes: Wake[]; refused?: string; tell?: { desk?: string; text: string; from?: string; quiet?: boolean } };

async function takeOne(admin: TalentAdminClient, store: ConnectionStore, db: DeskDb, row: Row, bundle: RequestBundle): Promise<Taken> {
  const { request } = bundle;
  const by = request.madeBy;
  const meta = (row.meta ?? {}) as Row;
  try {
    if (meta.kind === "found") {
      const { wakes } = await writeFound(store, { requestId: request.id, text: row.body, by });
      // Members it recommends: the asker knows of them from here on, and decides on them as on anyone who said yes.
      const told = await db.query(
        "select p.talent_id from public.headhunter_ledger l join public.headhunter_people p on p.id = l.person_id where l.message_id = $1 and l.kind = 'recommendation' and p.talent_id is not null",
        [row.id],
      );
      for (const { talent_id: personId } of told)
        if (bundle.pairs.some(pair => pair.personId === personId && pair.answer === "yes")) await store.addFact({ kind: "recommended", requestId: request.id, personId, key: `recommended:${request.id}:${personId}` });
      return { wakes };
    }
    if (meta.kind === "questions") {
      await replaceFile(store, requestFile(request.id, QUESTIONS_FILE), String(row.body).trim(), by);
      await store.addFact({ kind: "questions_left", requestId: request.id, info: { soon: Boolean(meta.soon) } });
      return { wakes: meta.soon && row.body.trim() && !request.closedAt ? [{ personId: by, kind: "needs_answer", requestId: request.id, otherId: null }] : [] };
    }
    const [person] = await db.query("select id, name, talent_id from public.headhunter_people where id = $1", [String(row.desk).split("/")[1]]);
    if (!person?.talent_id) return { wakes: [], refused: "they have no Harper account." };
    if (meta.kind === "ask") {
      const side = await askingSide(store, request);
      const result = await askPeople(store, {
        requestId: request.id, actorId: by, people: [{ personId: person.talent_id, why: row.body, more: String(meta.more ?? "") }],
        mayReach: async personId => await mayReachPerson(admin, store, personId) ?? (await keptFromAskingSide(admin, store, personId, side) ? CANNOT_ASK : null),
      });
      const [outcome] = result.outcomes;
      if (outcome.asked) return { wakes: result.wakes };
      return { wakes: [], refused: outcome.why ?? CANNOT_ASK, tell: { desk: `searches/${row.search_id}`, text: `${person.name} (people/${person.id}) was not asked: ${outcome.why ?? CANNOT_ASK}. They have heard nothing.` } };
    }
    if (meta.kind === "note") return passNote(store, { requestId: request.id, personId: person.talent_id, from: "requester", actorId: by, note: row.body });
    return { wakes: [], refused: `nothing here takes "${meta.kind}".` };
  } catch (error) {
    if (!(error instanceof ConnectionError)) throw error;
    return { wakes: [], refused: error.message };
  }
}

async function tellDesk(db: DeskDb, desk: string, text: string, now: Date, quiet: boolean, from = THEIR_HARPER) {
  await db.query(
    "insert into public.headhunter_events (id, desk, due_at, kind, from_label, body, quiet, created_at) values ($1, $2, $3, 'note', $4, $5, $6, $3)",
    [await nextId(db.query, "e"), desk, now.toISOString(), from, text, quiet],
  );
}
