// System records. Harper cannot read or write any of this directly; it sees these facts only
// through tool results and the files the runner puts in front of a wake. The web app writes
// the same tables (supabase/migrations/20261214120500_headhunter.sql).
import { createHash, randomBytes } from "node:crypto";
import type { Db, Row } from "./db.js";
import type { Placing } from "../../src/lib/headhunter/scores.js";

export type DeskId = string; // "searches/<id>" | "people/<id>" | "harper/review"
export const REVIEW_DESK: DeskId = "harper/review";

export type WakeEvent = {
  id: string;
  desk: DeskId;
  at: string; // ISO time the event becomes due
  kind: "request" | "message" | "note" | "timer" | "document" | "call";
  from: string; // who caused it, in words the model can read
  text: string;
  status: "pending" | "done" | "cancelled" | "failed";
  createdAt: string;
  wakeId?: string;
  attempts?: number;
  // A note that can wait: it is handed over at the desk's next wake and does not cause one.
  quiet?: boolean;
  messageId?: string;
};

export type Party = "client" | "person" | "team";
export type Delivery = "held" | "queued" | "sending" | "sent" | "failed" | "bounced" | "discarded";

// How `delivery_detail` starts when Harper itself, and not the team, dropped a waiting message.
export const TAKEN_BACK = "Taken back by Harper.";

export type Message = {
  id: string;
  ts: string;
  desk: DeskId;
  dir: "in" | "out";
  party: Party;
  who: string;
  channel: string; // "email" | "slack" | "team" | "call"
  subject?: string;
  text: string;
  wakeId?: string;
  delivery?: Delivery;
  introFor?: string; // set on an introduction: the other desk it also went to
  // System fields: never shown to the model.
  to?: string[];
  cc?: string[];
  fromEmail?: string;
  providerId?: string;
  rfcMessageId?: string;
  inReplyTo?: string;
  deliveryDetail?: string;
  claimedAt?: string; // real time a runner took it to send
  meta?: Row;
};

export type Contact = { name: string; email: string };

export type SearchRec = {
  id: string;
  company: string;
  contacts: Contact[];
  origin: "request" | "team";
  replyToken: string;
  createdAt: string;
  suppressed?: { at: string; reason: string };
  closedAt?: string;
};

export type PersonRec = {
  id: string;
  name: string;
  emails: string[];
  refs: string[];
  replyToken: string;
  createdAt: string;
  suppressed?: { at: string; reason: string };
  talentId?: string;
};

export type Consent = { at: string; agreed: string; named: boolean };

// One line of what happened between a search and a person, kept by the system: what the
// company was shown or told about them, and what came of it. A line tied to a message counts
// as known to the company only once that message went out.
export const DISCLOSURES = ["calibration", "recommendation", "status"] as const;
export const OUTCOMES = ["wants_to_meet", "passed", "meeting_set", "met", "fell_through", "example_liked", "example_maybe", "example_not_it"] as const;
// What the company made of someone, whether they were brought to it or shown as an example.
export const VERDICTS: readonly LedgerKind[] = ["wants_to_meet", "passed", "example_liked", "example_maybe", "example_not_it"];
// The person's own answer, and Harper's decision not to connect someone who wanted it.
export const ANSWERS = ["wants_in", "turned_down", "not_brought"] as const;
export type LedgerKind = (typeof DISCLOSURES)[number] | (typeof OUTCOMES)[number] | (typeof ANSWERS)[number];
export type LedgerLine = {
  at: string; search: string; person?: string; ref: string; name: string; kind: LedgerKind; text: string; forecast?: string; messageId?: string; delivery?: Delivery;
};

export type Link = { search: string; person: string; openedAt: string; consent?: Consent };

// `at` is when it happened and `by` which researcher did it, for steps read from the session (trace.ts).
export type WakeStep = { type: string; name?: string; input?: any; text?: string; error?: boolean; at?: string; by?: string };
export type WakeRecord = {
  id: string;
  desk: DeskId;
  at: string;
  model: string;
  system?: string;
  events: WakeEvent[];
  prompt: string;
  steps: WakeStep[];
  conclusion: string;
  ended?: string;
  turns: number;
  costUsd: number;
  usage?: unknown;
  startedAt: string;
  finishedAt?: string;
};

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? new Date(String(v)).toISOString() : "");
const opt = <T>(v: T | null | undefined) => (v === null ? undefined : v);

export const newToken = () => randomBytes(24).toString("hex").slice(0, 32);

const toSearch = (r: Row): SearchRec => ({
  id: r.id, company: r.company, contacts: r.contacts ?? [], origin: r.origin, replyToken: r.reply_token, createdAt: iso(r.created_at),
  suppressed: r.suppressed_at ? { at: iso(r.suppressed_at), reason: r.suppressed_reason ?? "" } : undefined,
  closedAt: r.closed_at ? iso(r.closed_at) : undefined,
});
const toPerson = (r: Row): PersonRec => ({
  id: r.id, name: r.name, emails: r.emails ?? [], refs: r.refs ?? [], replyToken: r.reply_token, createdAt: iso(r.created_at),
  suppressed: r.suppressed_at ? { at: iso(r.suppressed_at), reason: r.suppressed_reason ?? "" } : undefined,
  talentId: opt(r.talent_id),
});
const toLink = (r: Row): Link => ({ search: r.search_id, person: r.person_id, openedAt: iso(r.opened_at), consent: opt(r.consent) });
const toEvent = (r: Row): WakeEvent => ({
  id: r.id, desk: r.desk, at: iso(r.due_at), kind: r.kind, from: r.from_label, text: r.body, status: r.status, createdAt: iso(r.created_at),
  wakeId: opt(r.wake_id), attempts: r.attempts, quiet: r.quiet || undefined, messageId: opt(r.message_id),
});
export const toMessage = (r: Row): Message => ({
  id: r.id, ts: iso(r.ts), desk: r.desk, dir: r.dir, party: r.party, who: r.who, channel: r.channel, subject: opt(r.subject), text: r.body,
  wakeId: opt(r.wake_id), delivery: opt(r.delivery), introFor: opt(r.intro_for), to: r.to_emails, cc: r.cc_emails, fromEmail: opt(r.from_email),
  providerId: opt(r.provider_id), rfcMessageId: opt(r.rfc_message_id), inReplyTo: opt(r.in_reply_to), deliveryDetail: opt(r.delivery_detail), meta: r.meta,
  claimedAt: r.claimed_at ? iso(r.claimed_at) : undefined,
});
const toWake = (r: Row): WakeRecord => ({
  id: r.id, desk: r.desk, at: iso(r.at), model: r.model, system: opt(r.system_hash), events: r.events ?? [], prompt: r.prompt ?? "",
  steps: r.steps ?? [], conclusion: r.conclusion ?? "", ended: opt(r.ended), turns: r.turns ?? 0, costUsd: Number(r.cost_usd ?? 0),
  usage: r.usage, startedAt: iso(r.started_at), finishedAt: r.finished_at ? iso(r.finished_at) : undefined,
});
const toLedger = (r: Row): LedgerLine => ({
  at: iso(r.at), search: r.search_id, person: opt(r.person_id), ref: r.ref, name: r.name, kind: r.kind, text: r.body, forecast: opt(r.forecast),
  messageId: opt(r.message_id), delivery: opt(r.delivery),
});
const byIdNumber = (a: { id: string }, b: { id: string }) => Number(a.id.slice(1)) - Number(b.id.slice(1));

// Start and end of the Asia/Seoul calendar day that contains `now`.
function seoulDay(now: Date) {
  const offset = 9 * 3_600_000;
  const start = new Date(Math.floor((now.getTime() + offset) / 86_400_000) * 86_400_000 - offset);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

export class Store {
  constructor(readonly db: Db) {}

  // The shared rules for documents and calls (src/lib/headhunter/shared.ts) take one of these.
  readonly query = (text: string, params?: unknown[]) => this.db.query(text, params);
  inTx<T>(fn: (query: Store["query"]) => Promise<T>) {
    return this.db.tx((db) => fn((text, params) => db.query(text, params)));
  }

  async nextId(prefix: string) {
    const [row] = await this.db.query<{ n: string }>("select nextval('public.headhunter_seq')::text as n");
    return `${prefix}${row.n}`;
  }

  // --- searches and people
  async search(id: string) {
    const [r] = await this.db.query("select * from public.headhunter_searches where id = $1", [id]);
    return r ? toSearch(r) : undefined;
  }
  async searches() {
    return (await this.db.query("select * from public.headhunter_searches order by created_at")).map(toSearch);
  }
  async addSearch(rec: SearchRec, intakeId?: string) {
    await this.db.query(
      `insert into public.headhunter_searches (id, company, contacts, origin, intake_id, reply_token, created_at)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [rec.id, rec.company, JSON.stringify(rec.contacts), rec.origin, intakeId ?? null, rec.replyToken, rec.createdAt],
    );
  }
  async updateSearch(id: string, patch: { contacts?: Contact[]; suppressed?: { at: string; reason: string }; closedAt?: string }) {
    if (patch.contacts) await this.db.query("update public.headhunter_searches set contacts = $2 where id = $1", [id, JSON.stringify(patch.contacts)]);
    if (patch.suppressed)
      await this.db.query("update public.headhunter_searches set suppressed_at = $2, suppressed_reason = $3 where id = $1", [id, patch.suppressed.at, patch.suppressed.reason]);
    if (patch.closedAt) await this.db.query("update public.headhunter_searches set closed_at = $2 where id = $1", [id, patch.closedAt]);
  }
  async person(id: string) {
    const [r] = await this.db.query("select * from public.headhunter_people where id = $1", [id]);
    return r ? toPerson(r) : undefined;
  }
  async people() {
    return (await this.db.query("select * from public.headhunter_people order by created_at")).map(toPerson);
  }
  async findPerson(ref: string, name: string) {
    const norm = normalizeRef(ref);
    const rows = (await this.db.query("select * from public.headhunter_people order by created_at")).map(toPerson);
    if (!norm) return rows.find((p) => p.name === name);
    return rows.find((p) => p.refs.some((r) => normalizeRef(r) === norm)) ?? rows.find((p) => p.refs.some((r) => pageOf(r) === pageOf(ref)) && (ownPage(ref) || sameName(p.name, name)));
  }
  // Everyone on record with this page, whatever their name.
  async peopleAt(ref: string) {
    return (await this.people()).filter((p) => p.refs.some((r) => pageOf(r) === pageOf(ref)));
  }
  async findPersonByEmail(emails: string[]) {
    const wanted = emails.map((e) => e.trim().toLowerCase());
    const [r] = await this.db.query(
      "select * from public.headhunter_people where exists (select 1 from unnest(emails) e where lower(e) = any($1::text[])) order by created_at limit 1",
      [wanted],
    );
    return r ? toPerson(r) : undefined;
  }
  async hasPersonId(id: string) {
    return Boolean(await this.person(id));
  }
  // Adds a person unless `limit` people were already first approached on the same Seoul day.
  // The count and the insert happen under one lock, so two runners cannot both take the last place.
  // Someone who had opted out before they were added is kept (so they are not looked up
  // again) but is never written to, so they take no place.
  async addPersonWithinDailyLimit(rec: PersonRec, limit: number) {
    return this.db.tx(async (db) => {
      await db.query("select pg_advisory_xact_lock(hashtext('headhunter_new_people'))");
      const { start, end } = seoulDay(new Date(rec.createdAt));
      const [row] = await db.query<{ n: string }>(
        `select count(*)::text as n from public.headhunter_people
          where created_at >= $1 and created_at < $2 and (suppressed_at is null or suppressed_at >= created_at)`,
        [start.toISOString(), end.toISOString()],
      );
      const opened = Number(row.n);
      if (!rec.suppressed && opened >= limit) return { ok: false as const, opened };
      await db.query(
        `insert into public.headhunter_people (id, name, emails, refs, reply_token, talent_id, created_at, suppressed_at, suppressed_reason)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [rec.id, rec.name, rec.emails, rec.refs, rec.replyToken, rec.talentId ?? null, rec.createdAt, rec.suppressed?.at ?? null, rec.suppressed?.reason ?? null],
      );
      return { ok: true as const, opened };
    });
  }
  async updatePerson(id: string, patch: { refs?: string[]; emails?: string[]; suppressed?: { at: string; reason: string }; talentId?: string | null }) {
    if (patch.refs) await this.db.query("update public.headhunter_people set refs = $2 where id = $1", [id, patch.refs]);
    if (patch.emails) await this.db.query("update public.headhunter_people set emails = $2 where id = $1", [id, patch.emails]);
    if (patch.suppressed)
      await this.db.query("update public.headhunter_people set suppressed_at = $2, suppressed_reason = $3 where id = $1", [id, patch.suppressed.at, patch.suppressed.reason]);
    if (patch.talentId !== undefined) await this.db.query("update public.headhunter_people set talent_id = $2 where id = $1", [id, patch.talentId]);
  }

  // --- links between a search and a person
  async link(search: string, person: string) {
    const [r] = await this.db.query("select * from public.headhunter_links where search_id = $1 and person_id = $2", [search, person]);
    return r ? toLink(r) : undefined;
  }
  async linksOfSearch(search: string) {
    return (await this.db.query("select * from public.headhunter_links where search_id = $1 order by opened_at", [search])).map(toLink);
  }
  async linksOfPerson(person: string) {
    return (await this.db.query("select * from public.headhunter_links where person_id = $1 order by opened_at", [person])).map(toLink);
  }
  async addLink(link: Link) {
    await this.db.query(
      "insert into public.headhunter_links (search_id, person_id, opened_at) values ($1, $2, $3) on conflict do nothing",
      [link.search, link.person, link.openedAt],
    );
  }
  async setConsent(search: string, person: string, consent: Consent) {
    await this.db.query("update public.headhunter_links set consent = $3 where search_id = $1 and person_id = $2", [search, person, JSON.stringify(consent)]);
  }

  // --- ledger
  async addLedger(line: Omit<LedgerLine, "delivery">, wakeId?: string) {
    await this.db.query(
      `insert into public.headhunter_ledger (at, search_id, person_id, ref, name, kind, body, forecast, message_id, wake_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [line.at, line.search, line.person ?? null, normalizeRef(line.ref), line.name, line.kind, line.text, line.forecast ?? null, line.messageId ?? null, wakeId ?? null],
    );
  }
  // Lines written before a conversation opened with this person become theirs.
  async attachLedger(person: PersonRec) {
    await this.db.query("update public.headhunter_ledger set person_id = $1 where person_id is null and ref = any($2::text[])", [person.id, person.refs.map(normalizeRef)]);
  }
  private async ledger(where: string, params: unknown[]) {
    return (
      await this.db.query(
        `select l.*, m.delivery from public.headhunter_ledger l left join public.headhunter_messages m on m.id = l.message_id where ${where} order by l.at, l.id`,
        params,
      )
    ).map(toLedger);
  }
  async ledgerOfSearch(search: string) {
    return this.ledger("l.search_id = $1", [search]);
  }
  // Lines about someone shown to a company before Harper ever wrote to them carry only the
  // profile they were shown by.
  async ledgerOfPerson(person: PersonRec) {
    return this.ledger("l.person_id = $1 or l.ref = any($2::text[])", [person.id, person.refs.map(normalizeRef)]);
  }
  async ledgerAll() {
    return this.ledger("true", []);
  }
  // How often a yes led to a meeting, counted for each side, across all searches.
  async connectionCounts() {
    return (await this.db.query<Record<string, number>>("select * from public.headhunter_connection_counts"))[0];
  }

  // --- everyone looked at in any search: one file per public profile, outside every desk
  async poolFile(ref: string) {
    const path = poolPath(ref);
    return { path, body: await this.readFile(path) };
  }
  async poolFileOf(person: PersonRec) {
    return this.poolFileFor(person.name, person.refs.length ? person.refs : [person.id]);
  }
  // Someone first found on a lab page and later on LinkedIn is one person, so any of their
  // pages leads to their file. A lab's page or a paper is also other people's: there the name
  // has to agree.
  async poolFileFor(name: string, refs: string[]) {
    for (const ref of refs) {
      const file = await this.poolFile(personRef(ref, name));
      if (file.body) return file;
    }
    for (const ref of refs) {
      const page = pageOf(ref);
      const rows = page ? await this.db.query<{ path: string; body: string }>("select path, body from public.headhunter_files where path like 'pool/%' and position($1 in lower(body)) > 0 order by path", [page]) : [];
      const hit = rows.find((r) => refsIn(r.body).some((x) => pageOf(x) === page) && (ownPage(ref) || sameName(nameIn(r.body), name)));
      if (hit) return hit;
    }
    return this.poolFile(personRef(refs[0], name));
  }
  // Lines in the library that hold any of the words, file by file.
  async searchLibrary(words: string[], most: number) {
    const low = words.map((w) => w.toLowerCase());
    const files = await this.filesUnder("library/");
    return files
      .map((f) => ({ path: f.path, lines: f.body.split("\n").filter((l) => low.some((w) => l.toLowerCase().includes(w))) }))
      .filter((f) => f.lines.length)
      .sort((a, b) => b.lines.length - a.lines.length)
      .slice(0, most);
  }
  async searchPool(words: string[], limit: number) {
    return this.db.query<{ path: string; body: string; hits: number }>(
      `select path, body, hits from (
         select path, body, (select count(*)::int from unnest($1::text[]) w where body ilike '%' || w || '%') as hits
           from public.headhunter_files where path like 'pool/%') f
        where hits > 0 order by hits desc, path limit $2`,
      [words.map((w) => w.replace(/[%_\\]/g, "\\$&")), limit],
    );
  }

  // --- the team's Slack thread for a desk
  async teamThread(desk: DeskId) {
    const [r] = await this.db.query<{ channel: string; ts: string }>("select channel, ts from public.headhunter_team_threads where desk = $1", [desk]);
    return r;
  }
  async setTeamThread(desk: DeskId, channel: string, ts: string) {
    await this.db.query("insert into public.headhunter_team_threads (desk, channel, ts) values ($1, $2, $3) on conflict (desk) do nothing", [desk, channel, ts]);
  }

  // --- events
  // One pending wake for a desk that should always have one, however many runners ask.
  async ensurePending(desk: DeskId, at: string, text: string, createdAt: string) {
    await this.db.tx(async (db) => {
      await db.query("select pg_advisory_xact_lock(hashtext('headhunter_ensure_' || $1))", [desk]);
      const rows = await db.query("select 1 from public.headhunter_events where desk = $1 and status = 'pending' and not quiet limit 1", [desk]);
      if (!rows.length) await new Store(db).enqueue({ desk, at, kind: "timer", from: "yourself", text }, createdAt);
    });
  }
  async enqueue(ev: Omit<WakeEvent, "id" | "status" | "createdAt">, createdAt: string) {
    const id = await this.nextId("e");
    await this.db.query(
      `insert into public.headhunter_events (id, desk, due_at, kind, from_label, body, quiet, message_id, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, ev.desk, ev.at, ev.kind, ev.from, ev.text, Boolean(ev.quiet), ev.messageId ?? null, createdAt],
    );
    return id;
  }
  async pending() {
    return (await this.db.query("select * from public.headhunter_events where status = 'pending' order by due_at, created_at")).map(toEvent);
  }
  async pendingFor(desk: DeskId) {
    return (await this.db.query("select * from public.headhunter_events where status = 'pending' and desk = $1 order by due_at, created_at", [desk])).map(toEvent);
  }
  async finish(ids: string[], wakeId: string) {
    await this.db.query("update public.headhunter_events set status = 'done', wake_id = $2 where id = any($1::text[])", [ids, wakeId]);
  }
  // A wake that broke (process died, limit hit) leaves its events to be tried once more;
  // after that they are set aside for a person to look at instead of looping.
  async retryOrFail(ids: string[], wakeId: string) {
    await this.db.query(
      `update public.headhunter_events set attempts = attempts + 1,
         status = case when attempts + 1 >= 2 then 'failed' else status end,
         wake_id = case when attempts + 1 >= 2 then $2 else wake_id end
       where id = any($1::text[]) and status = 'pending'`,
      [ids, wakeId],
    );
  }
  // Wakes of this desk whose session never finished. Asked while holding the desk, so none of
  // them can still be at work.
  async closeBrokenWakes(desk: DeskId) {
    const rows = await this.db.query("update public.headhunter_wakes set finished_at = now(), ended = 'the session stopped before it was done' where desk = $1 and finished_at is null returning id, events", [desk]);
    for (const r of rows) await this.retryOrFail((r.events as WakeEvent[]).map((e) => e.id), r.id);
  }
  async failed() {
    return (await this.db.query("select * from public.headhunter_events where status = 'failed' order by created_at")).map(toEvent);
  }
  async cancel(desk: DeskId, id: string) {
    const rows = await this.db.query(
      "update public.headhunter_events set status = 'cancelled' where id = $1 and desk = $2 and status = 'pending' and kind = 'timer' returning *",
      [id, desk],
    );
    return rows[0] ? toEvent(rows[0]) : undefined;
  }

  // --- messages
  async addMessage(msg: Omit<Message, "id">, dedupeKey?: string) {
    const id = await this.nextId("m");
    const rows = await this.db.query(
      `insert into public.headhunter_messages (id, ts, desk, dir, party, who, channel, subject, body, wake_id, delivery, intro_for,
         to_emails, cc_emails, from_email, in_reply_to, dedupe_key, meta)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       on conflict (dedupe_key) where dedupe_key is not null do nothing returning *`,
      [
        id, msg.ts, msg.desk, msg.dir, msg.party, msg.who, msg.channel, msg.subject ?? null, msg.text, msg.wakeId ?? null, msg.delivery ?? null,
        msg.introFor ?? null, msg.to ?? [], msg.cc ?? [], msg.fromEmail ?? null, msg.inReplyTo ?? null, dedupeKey ?? null, JSON.stringify(msg.meta ?? {}),
      ],
    );
    return rows[0] ? toMessage(rows[0]) : undefined;
  }
  async message(id: string) {
    const [r] = await this.db.query("select * from public.headhunter_messages where id = $1", [id]);
    return r ? toMessage(r) : undefined;
  }
  async messages(desk?: DeskId): Promise<Message[]> {
    const rows = desk
      ? await this.db.query("select * from public.headhunter_messages where desk = $1 or intro_for = $1", [desk])
      : await this.db.query("select * from public.headhunter_messages");
    return rows.map(toMessage).sort((a, b) => a.ts.localeCompare(b.ts) || byIdNumber(a, b));
  }
  async messagesOfWake(wakeId: string) {
    return (await this.db.query("select * from public.headhunter_messages where wake_id = $1", [wakeId])).map(toMessage).sort(byIdNumber);
  }
  // Messages the team changed or threw away since a time: what they saw that Harper didn't.
  async teamEdits(since: string) {
    return (
      await this.db.query(
        "select * from public.headhunter_messages where ts >= $1 and dir = 'out' and (delivery = 'discarded' or meta ? 'original') order by ts",
        [since],
      )
    ).map(toMessage);
  }
  async messagesByDelivery(delivery: Delivery) {
    return (await this.db.query("select * from public.headhunter_messages where delivery = $1", [delivery])).map(toMessage).sort((a, b) => a.ts.localeCompare(b.ts));
  }
  // Moves a message from one delivery state to the next only if it is still in the first,
  // so that one message is sent by one runner once.
  async claimDelivery(id: string, from: Delivery, to: Delivery) {
    const rows = await this.db.query(
      "update public.headhunter_messages set delivery = $3, claimed_at = case when $3 = 'sending' then now() else claimed_at end where id = $1 and delivery = $2 returning *",
      [id, from, to],
    );
    return rows[0] ? toMessage(rows[0]) : undefined;
  }
  async setDelivery(id: string, patch: { delivery: Delivery; providerId?: string; rfcMessageId?: string; detail?: string; deliveredAt?: string; subject?: string; inReplyTo?: string }) {
    await this.db.query(
      `update public.headhunter_messages set delivery = $2, provider_id = coalesce($3, provider_id), rfc_message_id = coalesce($4, rfc_message_id),
         delivery_detail = $5, delivered_at = coalesce($6, delivered_at), subject = coalesce($7, subject), in_reply_to = coalesce($8, in_reply_to) where id = $1`,
      [id, patch.delivery, patch.providerId ?? null, patch.rfcMessageId ?? null, patch.detail ?? null, patch.deliveredAt ?? null, patch.subject ?? null, patch.inReplyTo ?? null],
    );
  }

  // --- files: a desk's markdown, one row per path
  async readFile(p: string) {
    const [r] = await this.db.query<{ body: string }>("select body from public.headhunter_files where path = $1", [p]);
    return r?.body;
  }
  async filesUnder(prefix: string) {
    return this.db.query<{ path: string; body: string; updated_at: Date }>(
      "select path, body, updated_at from public.headhunter_files where path like $1 order by path",
      [`${prefix.replace(/[%_\\]/g, "\\$&")}%`],
    );
  }
  async filesChangedSince(since: string) {
    return this.db.query<{ path: string; body: string; updated_at: Date }>(
      "select path, body, updated_at from public.headhunter_files where updated_at >= $1 and path not like 'pool/%' order by path",
      [since],
    );
  }
  // Every reachable person's MATCHING.md: what they would want to hear about, for searches.
  async matchingFiles() {
    return this.db.query<{ path: string; body: string; updated_at: Date }>(
      `select f.path, f.body, f.updated_at from public.headhunter_files f
         join public.headhunter_people p on f.path = 'people/' || p.id || '/MATCHING.md'
        where p.suppressed_at is null order by f.path`,
    );
  }
  // Every open search's MATCHING.md: what it offers and to whom, for the people's desks.
  async openingFiles() {
    return this.db.query<{ path: string; body: string; updated_at: Date }>(
      `select f.path, f.body, f.updated_at from public.headhunter_files f
         join public.headhunter_searches s on f.path = 'searches/' || s.id || '/MATCHING.md'
        where s.closed_at is null and s.suppressed_at is null order by f.path`,
    );
  }
  async writeFile(p: string, body: string, at: string, wakeId?: string) {
    await this.db.tx(async (db) => {
      const [old] = await db.query<{ body: string }>("select body from public.headhunter_files where path = $1 for update", [p]);
      if (old?.body === body) return;
      if (old) await db.query("insert into public.headhunter_file_history (path, body, replaced_at, wake_id) values ($1, $2, $3, $4)", [p, old.body, at, wakeId ?? null]);
      await db.query(
        `insert into public.headhunter_files (path, body, updated_at, wake_id) values ($1, $2, $3, $4)
         on conflict (path) do update set body = excluded.body, updated_at = excluded.updated_at, wake_id = excluded.wake_id`,
        [p, body, at, wakeId ?? null],
      );
    });
  }
  async deleteFile(p: string, at: string, wakeId?: string) {
    await this.db.tx(async (db) => {
      const [old] = await db.query<{ body: string }>("delete from public.headhunter_files where path = $1 returning body", [p]);
      if (old) await db.query("insert into public.headhunter_file_history (path, body, replaced_at, wake_id) values ($1, $2, $3, $4)", [p, old.body, at, wakeId ?? null]);
    });
  }

  // --- desks: one wake at a time per desk, across every runner
  async claimDesk(desk: DeskId, holder: string, minutes: number) {
    await this.db.query("insert into public.headhunter_desks (desk) values ($1) on conflict do nothing", [desk]);
    const rows = await this.db.query(
      `update public.headhunter_desks set lease_holder = $2, lease_until = now() + make_interval(mins => $3)
       where desk = $1 and (lease_until is null or lease_until < now() or lease_holder = $2) returning desk`,
      [desk, holder, minutes],
    );
    return rows.length > 0;
  }
  // A session on this machine is over: whatever it still held is free for the next one.
  async releaseSessions() {
    await this.db.query("update public.headhunter_desks set lease_until = now() where lease_holder like 'session:%' and lease_until > now()");
  }
  async passDesk(desk: DeskId, from: string, to: string, minutes: number) {
    await this.db.query("update public.headhunter_desks set lease_holder = $3, lease_until = now() + make_interval(mins => $4) where desk = $1 and lease_holder = $2", [desk, from, to, minutes]);
  }
  async deskHeldBy(desk: DeskId, holder: string) {
    return (await this.db.query("select 1 from public.headhunter_desks where desk = $1 and lease_holder = $2 and lease_until > now()", [desk, holder])).length > 0;
  }
  async releaseDesk(desk: DeskId, holder: string) {
    await this.db.query("update public.headhunter_desks set lease_holder = null, lease_until = null where desk = $1 and lease_holder = $2", [desk, holder]);
  }
  async lastWake(desk: DeskId) {
    const [r] = await this.db.query("select last_wake_at, last_conclusion from public.headhunter_desks where desk = $1 and last_wake_at is not null", [desk]);
    return r ? { at: iso(r.last_wake_at), conclusion: r.last_conclusion ?? "" } : undefined;
  }

  // --- wakes
  async startWake(w: { id: string; desk: DeskId; at: string; model: string; system: string; systemText: string; events: WakeEvent[]; prompt: string; runner: string }) {
    await this.db.query("insert into public.headhunter_prompts (hash, body) values ($1, $2) on conflict do nothing", [w.system, w.systemText]);
    await this.db.query(
      "insert into public.headhunter_wakes (id, desk, at, model, system_hash, events, prompt, runner) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [w.id, w.desk, w.at, w.model, w.system, JSON.stringify(w.events), w.prompt, w.runner],
    );
  }
  async finishWake(w: { id: string; desk: DeskId; at: string; steps: WakeStep[]; conclusion: string; ended: string; turns: number; costUsd: number; usage?: unknown }) {
    await this.db.query(
      "update public.headhunter_wakes set steps = $2, conclusion = $3, ended = $4, turns = $5, cost_usd = $6, usage = $7, finished_at = now() where id = $1",
      [w.id, JSON.stringify(w.steps), w.conclusion, w.ended, w.turns, w.costUsd, JSON.stringify(w.usage ?? null)],
    );
    await this.db.query(
      `insert into public.headhunter_desks (desk, last_wake_at, last_conclusion) values ($1, $2, $3)
       on conflict (desk) do update set last_wake_at = excluded.last_wake_at, last_conclusion = excluded.last_conclusion`,
      [w.desk, w.at, w.conclusion],
    );
  }
  async wake(id: string) {
    const [r] = await this.db.query("select * from public.headhunter_wakes where id = $1", [id]);
    return r ? toWake(r) : undefined;
  }
  async wakes(desk?: DeskId) {
    const rows = desk
      ? await this.db.query("select * from public.headhunter_wakes where desk = $1", [desk])
      : await this.db.query("select * from public.headhunter_wakes");
    return rows.map(toWake).sort((a, b) => a.at.localeCompare(b.at) || byIdNumber(a, b));
  }
  // Desks with a lease now: somebody is working there.
  async leasedDesks() {
    return (await this.db.query<{ desk: string }>("select desk from public.headhunter_desks where lease_until > now()")).map((r) => r.desk);
  }
  // Past finished wakes of a desk, oldest first: when, why, what went out, how it ended.
  async wakeLog(desk: DeskId) {
    return (await this.wakes(desk)).filter((w) => w.finishedAt);
  }
  // What went out during wakes that never finished (the process died, or the session
  // stopped answering): the events will be tried again, and the retry has to know.
  async sentByUnfinishedWakes(desk: DeskId, currentWake: string) {
    const rows = await this.db.query(
      `select m.* from public.headhunter_messages m join public.headhunter_wakes w on w.id = m.wake_id
       where (m.desk = $1 or m.intro_for = $1) and m.dir = 'out' and w.finished_at is null and w.id <> $2`,
      [desk, currentWake],
    );
    return rows.map(toMessage).sort((a, b) => a.ts.localeCompare(b.ts));
  }

  // --- where people stand on a search's criteria (scores.ts), every placing, oldest first
  async placings(search: string): Promise<Placing[]> {
    const rows = await this.db.query("select at, ref, name, criterion, scale, score, reason, basis from public.headhunter_scores where search_id = $1 order by id", [search]);
    return rows.map((r) => ({ at: iso(r.at), ref: r.ref, name: r.name, criterion: r.criterion, scale: r.scale, score: r.score, reason: r.reason, basis: r.basis }));
  }
  async addPlacings(search: string, rows: Placing[], wakeId?: string) {
    await this.db.query(
      `insert into public.headhunter_scores (at, search_id, ref, name, criterion, scale, score, reason, basis, wake_id)
       select at, $2, ref, name, criterion, scale, score, reason, basis, $3
         from jsonb_to_recordset($1::jsonb) as x(at timestamptz, ref text, name text, criterion text, scale text, score smallint, reason text, basis text)`,
      [JSON.stringify(rows), search, wakeId ?? null],
    );
  }
  // Who each of these is among the people already placed: the same page, another page of theirs
  // that their file names, or, with no page given, the only one of that name. Someone new is
  // their own page; no page and no such person is null.
  async placedRefs(placed: Placing[], people: { name: string; profile?: string }[]) {
    const names = new Map(placed.map((r) => [r.ref, r.name]));
    const own = people.map((p) => (p.profile ? normalizeRef(personRef(p.profile, p.name)) : null));
    const fresh = people.flatMap((p, i) => (names.size && own[i] && !names.has(own[i]!) ? [pageOf(p.profile!)] : []));
    const files = fresh.length
      ? (await this.db.query<{ body: string }>("select body from public.headhunter_files where path like 'pool/%' and exists (select 1 from unnest($1::text[]) p where position(p in lower(body)) > 0)", [fresh])).map((f) => ({ name: nameIn(f.body), refs: refsIn(f.body) }))
      : [];
    return people.map((p, i) => {
      if (!p.profile) {
        const same = [...names].filter(([, n]) => sameName(n, p.name));
        return same.length === 1 ? same[0][0] : null;
      }
      if (names.has(own[i]!)) return own[i];
      const file = files.find((f) => f.refs.some((r) => pageOf(r) === pageOf(p.profile!)) && (ownPage(p.profile!) || sameName(f.name, p.name)));
      return file?.refs.find((r) => names.has(r)) ?? own[i];
    });
  }

  // --- contact lookups: what was paid for, so the same profile is not paid for twice
  async recordLookup(rec: { ref: string; name: string; source: string; found: boolean; costUsd: number; detail?: Row; at: string }) {
    await this.db.query(
      "insert into public.headhunter_lookups (ref, name, source, found, cost_usd, detail, at) values ($1, $2, $3, $4, $5, $6, $7)",
      [normalizeRef(personRef(rec.ref, rec.name)), rec.name, rec.source, rec.found, rec.costUsd, JSON.stringify(rec.detail ?? {}), rec.at],
    );
  }
  // How often the address service turned Harper itself away (a wrong key, no balance).
  async lookupsRefused(since: Date) {
    const [row] = await this.db.query<{ n: string }>(
      "select count(*) as n from public.headhunter_lookups where at > $1 and detail->>'status' in ('401', '402', '403') and detail->>'error' is not null",
      [since.toISOString()],
    );
    return Number(row.n);
  }
  async lookups(ref: string) {
    return this.db.query<{ source: string; found: boolean; cost_usd: string; at: Date; detail: Row }>(
      "select source, found, cost_usd, at, detail from public.headhunter_lookups where ref = $1 order by at desc, id desc",
      [normalizeRef(ref)],
    );
  }

  // --- Slack channels bound to a search
  async slackChannelsOf(search: string) {
    return this.db.query<{ channel_id: string; team_id: string | null; name: string | null }>(
      "select channel_id, team_id, name from public.headhunter_slack_channels where search_id = $1 order by bound_at",
      [search],
    );
  }
}

export function normalizeRef(ref: string) {
  // kr.linkedin.com, m.linkedin.com and www.linkedin.com are the same profile.
  return ref.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^(www\.|[a-z]{1,2}\.(?=linkedin\.com))/, "").replace(/[/?#]+$/, "");
}

const pageOf = (ref: string) => normalizeRef(ref.split("#")[0]);
// Pages that are one person's and nobody else's. Others (a lab's members, a paper, a record a
// program put together) can be several people's.
const ownPage = (ref: string) => /^(linkedin\.com\/in\/|orcid\.org\/|scholar\.google\.[a-z.]+\/.*user=|github\.com\/[^/]+$)/.test(pageOf(ref));
const hangul = (name: string) => name.match(/[가-힣]{2,5}/)?.[0];
const latin = (name: string) => name.replace(/\([^)]*\)/g, " ").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/-/g, "").match(/[a-z]+/g)?.sort().join("-") ?? "";
export const sameName = (a: string, b: string) => (hangul(a) && hangul(b) ? hangul(a) === hangul(b) : latin(a) ? latin(a) === latin(b) : a.trim() === b.trim());
// How a person is told apart everywhere: their own page, or a shared page with their name.
export const personRef = (ref: string, name: string) => (ownPage(ref) || !/[./]/.test(ref) ? ref : `${ref.trim().split("#")[0]}#${hangul(name) ?? (latin(name) || name.trim())}`);

// One person, one file, whoever looked them up and however the link was written.
export function poolPath(ref: string) {
  const norm = normalizeRef(ref);
  return `pool/${[slug(norm.split("/").pop() ?? ""), createHash("sha256").update(norm).digest("hex").slice(0, 10)].filter(Boolean).join("-")}.md`;
}

// A person's file: Harper's assessment of them as it is now, then what it rests on, oldest
// first. A new assessment takes the place of the earlier one; evidence only grows.
const EVIDENCE = "\n## What it rests on\n";
const MOVE = "\n## Would they move";
// Every public link that is this person's, from the head of their file.
const nameIn = (body: string) => body.match(/^# (.+)$/m)?.[1] ?? "";
export const refsIn = (body: string) => [...(body.split("\n## ")[0] ?? "").matchAll(/^(?:Profile|Also): (.+)$/gm)].map((m) => normalizeRef(personRef(m[1], nameIn(body))));
export function assessed(old: string | null | undefined, who: { name: string; profile: string; also?: string[] }, at: string, add: { assessment: string; evidence?: string; would_move?: string }) {
  const cut = old?.indexOf(EVIDENCE) ?? -1;
  const kept = cut < 0 ? "" : old!.slice(cut + EVIDENCE.length).trim();
  const evidence = [kept, add.evidence?.trim() ? `### ${at}\n\n${add.evidence.trim()}` : ""].filter(Boolean).join("\n\n");
  // How good someone is holds for years; whether they would move goes stale in months, so it
  // stands apart with its own date and stays as it was until something newer is known.
  const before = old?.slice(0, cut < 0 ? undefined : cut);
  const moveAt = before?.indexOf(MOVE) ?? -1;
  const move = add.would_move?.trim() ? `${MOVE}, ${at}\n\n${add.would_move.trim()}\n` : moveAt >= 0 ? `${before!.slice(moveAt).trimEnd()}\n` : "";
  const first = old?.match(/^Profile: (.+)$/m)?.[1] ?? who.profile;
  const links = [first, ...[...(old?.split("\n## ")[0] ?? "").matchAll(/^Also: (.+)$/gm)].map((m) => m[1]), who.profile, ...(who.also ?? [])];
  const also = links.filter((l, i) => links.findIndex((x) => pageOf(x) === pageOf(l)) === i).slice(1);
  return `# ${who.name}\n\nProfile: ${first}\n${also.map((l) => `Also: ${l}\n`).join("")}\n## Harper's assessment, ${at}\n\n${add.assessment.trim()}\n${move}${EVIDENCE}\n${evidence || "(nothing noted)"}\n`;
}
export const assessmentOf = (body?: string | null) => body?.match(/\n## Harper's assessment, [^\n]*\n\n([\s\S]*?)\n\n## (?:Would they move|What it rests on)/)?.[1]?.trim();

export function slug(text: string) {
  const ascii = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return ascii.slice(0, 40);
}
