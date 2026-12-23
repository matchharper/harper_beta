// Everything the model reads at the start of a wake is assembled here, so the whole
// input can be printed and inspected (`hh render`).
import fs from "node:fs";
import path from "node:path";
import { type Call, CALL_ENDS, callsOf, docChanges, docsOf, docVersion } from "../../src/lib/headhunter/shared.js";
import { ago, fmt } from "./clock.js";
import { config, DESK_SRC, TIME_ZONE } from "./config.js";
import { type DeskView, lastReview } from "./files.js";
import { criteriaIn, type Criterion, type Placing, scoreFiles, spread, stoodThen } from "../../src/lib/headhunter/scores.js";
import { THEIR_HARPER } from "./outbox.js";
import { ANSWERS, type Consent, type DeskId, DISCLOSURES, type LedgerLine, type Message, normalizeRef, OUTCOMES, type PersonRec, type Store, TAKEN_BACK, VERDICTS, type WakeEvent } from "./store.js";

export type DeskKind = "search" | "person" | "review";
export const deskKind = (desk: DeskId): DeskKind => (desk.startsWith("searches/") ? "search" : desk.startsWith("people/") ? "person" : "review");

const guide = (file: string) => fs.readFileSync(path.join(DESK_SRC, file), "utf8").trim();

// Every guide goes in whole, at every wake. Left to be opened when needed, they were opened
// three times in 33 wakes. The text is the same for all wakes, so the provider caches it;
// nothing that changes between wakes (time, events, files) belongs here.
export function systemPrompt(kind: DeskKind, request?: string) {
  // How a search a member asked for goes, and how one goes that nobody has asked for yet, are each for the other no guide.
  const not = kind === "review" ? [] : [...(kind === "search" && request ? [] : ["00-a-search-a-member-asked-for.md"]), ...(kind === "search" && request ? ["01-first-mail-to-a-company.md"] : [])];
  const steps = fs.readdirSync(path.join(DESK_SRC, "steps")).sort().filter((f) => !not.includes(f)).map((f) => guide(`steps/${f}`));
  return [guide("HARPER.md"), ...steps, ...(kind === "review" ? [guide("REVIEW.md"), guide("PRINCIPLES.md")] : [])].join("\n\n---\n\n");
}

// A file's contents, bounded so that nothing around it can be mistaken for part of the file.
function core(root: string, rel: string) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) return `<file path="${rel}" state="not written yet"/>`;
  const text = fs.readFileSync(file, "utf8");
  const cut = text.length > config.coreFileChars;
  const head = ` size="${text.length} of ${config.coreFileChars} characters"${cut ? ` showing="the first ${config.coreFileChars}"` : ""}`;
  return `<file path="${rel}"${head}>\n${(cut ? text.slice(0, config.coreFileChars) : text).trimEnd()}\n</file>`;
}

// A fact the system keeps. Harper reads it and cannot edit it.
export const record = (name: string, body: string) => `<record name="${name}">\n${body}\n</record>`;

// How the Harper who talks with a member's company signs what it passes on (src/lib/connections/hiringDesk.ts).
const NOTES_FROM = "Harper, who talks with them";

// The last text of a kind this desk gave that Harper: what stands now, and whether it waits for the team.
const given = (messages: Message[], kind: "found" | "questions") =>
  messages.filter((m) => m.channel === THEIR_HARPER && m.dir === "out" && m.meta?.kind === kind && m.delivery !== "discarded" && m.delivery !== "failed").at(-1);

// Where the conversation with the company stands, so that a wake caused by something
// else still knows what the company is already holding.
function companyThread(messages: Message[], desk: DeskId, now: Date) {
  // What this desk asks the Harper who talks with them is not something they have heard, and neither are its notes to this desk.
  const msgs = messages.filter((m) => m.party === "client" && m.meta?.kind !== "questions" && m.who !== NOTES_FROM && (m.dir === "in" || reached(m)));
  if (!msgs.length) return "No messages yet.";
  const lastIn = msgs.filter((m) => m.dir === "in").at(-1);
  const since = msgs.filter((m) => m.dir === "out" && (!lastIn || m.ts > lastIn.ts));
  const lines = [lastIn ? `They last wrote ${fmt(lastIn.ts)} (${ago(lastIn.ts, now)}).` : "They have not written."];
  lines.push(
    since.length
      ? `Harper has written ${since.length === 1 ? "once" : `${since.length} times`} since, which they have not answered: ${since.map((m) => fmt(m.ts)).join(", ")}.`
      : "Harper has not written since.",
  );
  const held = messages.filter((m) => m.party === "client" && m.dir === "out" && m.delivery === "held");
  if (held.length) lines.push(`${held.length === 1 ? "One message is" : `${held.length} messages are`} waiting for the Harper team to release ${held.length === 1 ? "it" : "them"}.`);
  lines.push(`The full conversation is in ${desk}/thread.md.`);
  return lines.join(" ");
}

// A message that went out, or is on its way: not one the team discarded or that failed.
export const reached = (m: Message) => !m.delivery || ["sent", "queued", "sending"].includes(m.delivery);

// Newest first, so that a list cut short leaves out what has stood longest.
function fileIndex(root: string, dir: string, now: Date) {
  const rows: { line: string; at: number }[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(child);
      else {
        const stat = fs.statSync(path.join(root, child));
        rows.push({ line: `${child} · ${stat.size} bytes · changed ${ago(stat.mtime, now)}`, at: stat.mtimeMs });
      }
    }
  };
  if (fs.existsSync(path.join(root, dir))) walk(dir);
  return rows.length ? rows.sort((a, b) => b.at - a.at).map((r) => r.line).join("\n") : "(empty)";
}

const quote = (who: string, at: string, text: string, extra = "") =>
  `<message from="${who}" at="${fmt(at)}"${extra}>\n${text.trim()}\n</message>`;

const deliveryNote: Record<string, string> = {
  held: "held for the Harper team, not delivered yet",
  queued: "being sent",
  sending: "being sent",
  failed: "could not be sent",
  bounced: "bounced, did not arrive",
  discarded: "discarded by the Harper team, never sent",
};

// A line Harper posted for the team's information. The conclusion of the wake says the same.
export const isReport = (m: Message) => m.party === "team" && m.meta?.kind === "report";

export function threadText(messages: Message[]) {
  return messages
    .filter((m) => !isReport(m))
    .map((m) => {
      const who = m.dir === "out" ? `Harper → ${m.who}` : m.who;
      const note = m.delivery === "discarded" && m.deliveryDetail?.startsWith(TAKEN_BACK) ? `never sent. ${m.deliveryDetail}` : m.delivery && deliveryNote[m.delivery];
      // A held mail leaves when the team releases it, which can be days after it was written.
      const left = m.dir === "out" && m.delivery === "sent" && m.deliveredAt && fmt(m.deliveredAt) !== fmt(m.ts) ? `sent ${fmt(m.deliveredAt)}` : "";
      const tags = [m.channel, m.subject ? `subject: ${m.subject}` : "", note || left];
      return quote(who, m.ts, m.text, ` via="${tags.filter(Boolean).join("; ")}"`);
    })
    .join("\n\n");
}

// System-record files inside the desk folder, written for each wake.
export async function writeSystemFiles(store: Store, view: Pick<DeskView, "root" | "desk" | "request">, now: Date) {
  const dir = path.join(view.root, view.desk);
  fs.mkdirSync(dir, { recursive: true });
  const header = "<!-- System record. Written by the system; edits are discarded. -->\n\n";
  const search = deskKind(view.desk) === "search";
  const [messages, talks, log] = await Promise.all([
    store.messages(view.desk),
    search ? conversations(store, view.desk.split("/")[1], now) : "",
    wakeLog(store, view.desk),
    writeDocs(store, view.root, view.desk),
    search && writeScores(store, view),
  ]);
  fs.writeFileSync(path.join(dir, "thread.md"), header + (threadText(messages) || "(no messages yet)") + "\n");
  if (search) fs.writeFileSync(path.join(dir, "conversations.md"), header + talks + "\n");
  if (view.request)
    for (const [name, kind] of [["SEARCH.md", "found"], ["QUESTIONS.md", "questions"]] as const) {
      const last = given(messages, kind);
      if (last) fs.writeFileSync(path.join(dir, name), `${last.text}\n`);
    }
  fs.writeFileSync(path.join(dir, "log.md"), header + (log || "(no earlier wakes)") + "\n");
}

// The other side's conversation, for a desk that may read it: each person's for a search, all
// that moved for the review. A person's desk gets a search's shared documents and not its
// conversation with the company, which names whom Harper brought it.
export async function writeLinkedThreads(store: Store, view: DeskView) {
  const kind = deskKind(view.desk);
  const desks = new Set([...view.linked].map((l) => `${kind === "search" ? "people" : "searches"}/${l}`));
  if (kind === "review") {
    const since = await lastReview(store);
    for (const m of await store.messages()) if (m.ts >= since) for (const d of [m.desk, m.introFor]) if (d && d !== view.desk) desks.add(d);
  }
  await Promise.all([...desks].map(async (desk) => {
    if (kind !== "person") {
      const file = path.join(view.root, desk, "thread.md");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `<!-- System record. -->\n\n${threadText(await store.messages(desk)) || "(no messages yet)"}\n`);
    }
    await writeDocs(store, view.root, desk);
  }));
}

async function writeDocs(store: Store, root: string, desk: DeskId) {
  for (const d of await docsOf(store.query, desk)) {
    fs.mkdirSync(path.join(root, desk, "docs"), { recursive: true });
    fs.writeFileSync(path.join(root, desk, "docs", `${d.id}.md`), `<!-- System record: the shared document "${d.title}", version ${d.version}. Change it with write_document. -->\n\n${d.body}\n`);
  }
}

// Where everyone stands on the criteria of a search: written for each wake, and again after
// `score_people`.
export async function writeScores(store: Store, view: Pick<DeskView, "root" | "desk">) {
  const id = view.desk.split("/")[1];
  const dir = path.join(view.root, view.desk, "scores");
  const rows = await store.placings(id);
  const said = await verdicts(store, id, rows, REACTIONS);
  // The latest word from each side about each person.
  const latest = new Map<string, Map<boolean, string>>();
  for (const v of said) latest.set(v.ref, (latest.get(v.ref) ?? new Map()).set(VERDICTS.includes(v.line.kind as never), `${TOLD[v.line.kind]} (${fmt(v.line.at)})`));
  const answers = new Map([...latest].map(([ref, by]) => [ref, [...by.values()].join("; ")]));
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [name, body] of scoreFiles(criteriaNow(view), rows, answers)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), `<!-- System record, written by \`score_people\`; edits are discarded. -->\n\n${body}`);
  }
}

const criteriaNow = (view: Pick<DeskView, "root" | "desk">) => {
  const file = path.join(view.root, view.desk, "CRITERIA.md");
  return criteriaIn(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
};

// What the company made of each person (and, with REACTIONS, what the people made of meeting it),
// oldest first, with who they are among those placed.
const REACTIONS: readonly string[] = [...VERDICTS, "wants_in", "turned_down"];
async function verdicts(store: Store, id: string, placed: Placing[], kinds: readonly string[] = VERDICTS) {
  const lines = (await store.ledgerOfSearch(id)).filter((l) => kinds.includes(l.kind));
  const refs = await store.placedRefs(placed, lines.map((l) => ({ name: l.name, profile: l.ref })));
  return lines.map((line, i) => ({ line, ref: refs[i]! }));
}

// The company's answers beside where Harper had placed each person: where the liked and the
// passed over part on a criterion it matters here, and where they don't it may not.
const VERDICTS_SHOWN = 40;
async function verdictLines(store: Store, id: string, criteria: Criterion[], rows: Placing[]) {
  const said = await verdicts(store, id, rows, REACTIONS);
  return [
    ...(said.length > VERDICTS_SHOWN ? [`(the latest ${VERDICTS_SHOWN} of ${said.length})`] : []),
    ...said.slice(-VERDICTS_SHOWN).map(({ line, ref }) => `- ${line.name}, ${fmt(line.at)}. ${TOLD[line.kind]}: ${line.text.replace(/\s+/g, " ").trim()}\n  Placed by then: ${stoodThen(criteria, rows, ref, line.at)}.`),
  ].join("\n");
}

// Documents the other side can edit: who saved last, and what changed since Harper read it.
async function sharedDocs(store: Store, desk: DeskId, now: Date) {
  const rows: string[] = [];
  for (const d of await docsOf(store.query, desk)) {
    const head = `- ${d.id} "${d.title}", version ${d.version}, last saved by ${d.updated_by} ${fmt(d.updated_at)} (${ago(d.updated_at, now)})${d.shared ? "; they have opened it to anyone with the link" : ""}. In full: ${desk}/docs/${d.id}.md`;
    const before = d.version > d.seen_version ? await docVersion(store.query, d.id, d.seen_version) : undefined;
    if (before === undefined) rows.push(head);
    else rows.push(`${head}\n  Since the version you last read (${d.seen_version}):\n${quote(d.updated_by, new Date(d.updated_at).toISOString(), docChanges(before, d.body) || "(only spacing or formatting changed)")}`);
  }
  return rows.join("\n");
}

const CALL_STATE: Record<Call["status"], string> = {
  ready: "not started", joining: "they have pressed the link; Harper is on its way in", joined: "Harper is in the room, waiting for them", live: "going on now", ended: "over", cancelled: "cancelled",
};
async function callList(store: Store, desk: DeskId) {
  return (await callsOf(store.query, desk))
    .map((c) => `- ${c.id} with ${c.with_whom}, ${c.minutes} minutes${c.planned_at ? `, agreed for ${fmt(c.planned_at)}` : ", whenever they like"}: ${CALL_STATE[c.status]}${c.status === "ended" ? ` (${fmt(c.ended_at!)}; ${CALL_ENDS[c.end_reason!]})` : ""}. For: ${c.goal.replace(/\s+/g, " ")}`)
    .join("\n");
}

// The desk's history, newest first, so that STATUS.md only has to hold the present.
async function wakeLog(store: Store, desk: DeskId) {
  const outward = new Set(["send", "ask_company", "take_back", "ask_team", "report", "introduce", "open_conversation", "tell", "record_consent", "record_answer", "record_outcome", "stop_contact", "close_search", "write_document", "set_up_call", "cancel_call"]);
  return (await store.wakeLog(desk))
    .reverse()
    .map((w) => {
      const did = w.steps
        .filter((s) => s.type === "tool" && s.name?.startsWith("mcp__harper__"))
        .map((s) => s.name!.replace("mcp__harper__", ""))
        .filter((n) => outward.has(n));
      return [
        `## ${fmt(w.at)}`,
        `Woken by: ${w.events.map((e) => reason(e).replace(/\.$/, "")).join("; ")}.`,
        `Used: ${did.length ? did.join(", ") : "nothing that reaches anyone"}.`,
        "",
        w.conclusion.trim(),
      ].join("\n");
    })
    .join("\n\n");
}

// While a meeting the company asked for hasn't happened, it can fall away. This shows whether
// anyone else is being talked with by then.
async function sinceTheirYes(store: Store, searchId: string) {
  const ledger = await store.ledgerOfSearch(searchId);
  const links = await store.linksOfSearch(searchId);
  const people = new Map((await store.people()).map((p) => [p.id, p.name]));
  const lines: string[] = [];
  for (const lines_ of groupBy(ledger, (l) => l.person ?? l.ref).values()) {
    const yes = lines_.find((l) => l.kind === "wants_to_meet");
    if (!yes || lines_.some((l) => l.kind === "met")) continue;
    const after = links.filter((l) => l.openedAt > yes.at && l.person !== yes.person).map((l) => people.get(l.person) ?? l.person);
    lines.push(`- ${yes.name}, since ${fmt(yes.at)}; not met. New people approached since: ${after.join(", ") || "none"}.`);
  }
  return lines.join("\n");
}

// How this company has answered about people so far, without saying who. It tells the one
// talking with a person how likely the company's yes is.
function companyAnswers(ledger: LedgerLine[]) {
  const people = [...groupBy(ledger, (l) => l.person ?? l.ref).values()];
  const count = (kind: string) => people.filter((p) => p.some((l) => l.kind === kind)).length;
  return `wanted to meet ${count("wants_to_meet")}, passed on ${count("passed")}`;
}

// The openings this person has not been asked about, as their searches describe them. Without
// these Harper could not say how the one it recommends compares.
const OPENINGS_SHOWN = 40;
async function otherOpenings(store: Store, view: DeskView) {
  const open = (await store.searches()).filter((s) => !s.closedAt && !s.suppressed && !view.linked.has(s.id));
  if (!open.length) return "(none: there is nothing else to compare with)";
  const told = new Map((await store.openingFiles()).map((f) => [f.path, f.body.trim()]));
  const rows = open.slice(0, OPENINGS_SHOWN).map((s) => `## ${s.company} (searches/${s.id})\n${told.get(`searches/${s.id}/MATCHING.md`)?.slice(0, 800) ?? "(nothing written yet)"}`);
  return [...rows, ...(open.length > OPENINGS_SHOWN ? [`(${open.length - OPENINGS_SHOWN} more: searches/*/MATCHING.md)`] : [])].join("\n\n");
}

// What the person agreed the company may hear, as recorded by their Harper.
function consentLine(consent?: Consent) {
  if (!consent) return "has not yet agreed that the company may hear anything from this conversation";
  const scope = consent.named ? "agreed that the company may learn who they are" : "agreed to something being passed on without their name";
  return `${scope} (${fmt(consent.at)}): "${consent.agreed}"`;
}

const TOLD: Record<string, string> = {
  calibration: "shown as an example to settle the direction (public profile)",
  recommendation: "recommended",
  status: "told",
  wants_to_meet: "The company wants to meet them",
  passed: "The company passed",
  example_liked: "The company liked this example",
  example_maybe: "The company would talk to someone like this, but not first",
  example_not_it: "The company said this example isn't it",
  meeting_set: "A meeting was set",
  met: "They met",
  fell_through: "It fell through",
  wants_in: "They want to meet the company",
  turned_down: "They said no to meeting",
  not_brought: "Harper decided not to connect them",
};
const ANSWER_KINDS = new Set<string>(ANSWERS);
const companyKnows = (lines: LedgerLine[]) => ledgerText(lines.filter((l) => !ANSWER_KINDS.has(l.kind)));
// Theirs and Harper's side of it, which the company has not been told through this record.
const ownAnswer = (lines: LedgerLine[]) => ledgerText(lines.filter((l) => ANSWER_KINDS.has(l.kind)));

// What the company has been told about someone, and what came of it, from the ledger. Every
// promise to a person about what the company knows is checked against this.
function ledgerText(lines: LedgerLine[]) {
  return lines
    .filter((l) => l.delivery !== "discarded" && l.delivery !== "failed")
    .map((l) => `${fmt(l.at)} ${TOLD[l.kind]}${l.text ? `: ${l.text}` : ""}${l.delivery === "held" ? " (waiting for the team to release; the company has not seen it)" : ""}`)
    .join("; ");
}

// Where the system got the address it writes to, so that Harper can answer the person who
// asks. It is not something to open with (Hojin, 12/16). The contact lookup keeps personal and university addresses (live/contacts.ts).
const ADDRESS_SOURCES: Record<string, string> = {
  "harper-people-data": "It is their own address, not an employer's, from Harper's people data: professional information gathered from public sources.",
  "harper-career": "It is the address they gave when they signed up to Harper Career.",
  treg: "It is their own address, not an employer's, found from their public profile through a contact-data provider.",
};

// The first part of a long text, saying where the rest is.
const cutAt = (body: string, chars: number, where: string) => (body.length > chars ? `${body.slice(0, chars)}\n(cut here: ${body.length - chars} more characters in ${where})` : body);

async function addressSource(store: Store, person: PersonRec) {
  for (const ref of person.refs) {
    const found = (await store.lookups(ref)).find((l) => l.found);
    if (found?.source === "published") return `It is the address they published themselves, on ${found.detail?.page}.`;
    if (found) return ADDRESS_SOURCES[found.source] ?? "";
  }
  return "";
}

// When another desk's Harper will next wake by itself (its own timer, or a note that wakes it).
// A desk leaving a note uses this to judge whether that Harper needs waking now.
export async function nextWakeLine(store: Store, desk: string, now: Date) {
  const next = (await store.pendingFor(desk as DeskId)).find((e) => !e.quiet);
  return next ? `its Harper ${wakeTime(next.at, now)}` : "its Harper has no wake set";
}

// A wake whose time has passed is waiting for a session to take it: "next wakes" with a time
// an hour ago reads as a time to count on, and desks made promises by it.
export function wakeTime(at: Date | string, now: Date) {
  return new Date(at) <= now ? `is due to wake now (it has been due since ${fmt(at)}, and wakes when a session takes it)` : `next wakes ${fmt(at)}`;
}

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

async function conversations(store: Store, search: string, now: Date) {
  const links = await store.linksOfSearch(search);
  const ledger = await store.ledgerOfSearch(search);
  const lines: string[] = [];
  const told = new Set<LedgerLine>();
  // Everyone's records at once: a search may be talking with dozens.
  const found = await Promise.all(
    links.map(async (l) => {
      const [person, messages, wakes] = await Promise.all([store.person(l.person), store.messages(`people/${l.person}`), nextWakeLine(store, `people/${l.person}`, now)]);
      return { l, person: person!, messages, wakes, file: await store.poolFileOf(person!) };
    }),
  );
  for (const { l, person, messages, wakes, file } of found) {
    const about = ledger.filter((x) => x.person === person.id || person.refs.some((r) => normalizeRef(r) === x.ref));
    about.forEach((x) => told.add(x));
    const every = messages.filter((m) => m.party === "person");
    const waiting = every.filter((m) => m.delivery === "held").at(-1);
    const msgs = every.filter((m) => m.dir === "in" || reached(m));
    const last = (dir: "in" | "out") => msgs.filter((m) => m.dir === dir).at(-1);
    const out = last("out");
    const inn = last("in");
    const facts = [
      `opened ${fmt(l.openedAt)}`,
      // A held mail leaves when the team releases it, which can be days after it was written.
      out ? `Harper's last message went out ${fmt(out.deliveredAt ?? out.ts)} (${ago(out.deliveredAt ?? out.ts, now)})` : waiting ? "nothing has reached them yet" : "Harper has not written yet",
      waiting ? `a message written ${fmt(waiting.ts)} waits for the team to release (\`take_back\` if it should not go out now)` : "",
      inn ? `they last wrote ${fmt(inn.ts)} (${ago(inn.ts, now)})` : "no reply yet",
      messages.some((m) => m.channel === THEIR_HARPER && m.meta?.kind === "ask") ? "a member, whom their own Harper talks with (`tell` reaches them through it)" : "",
      consentLine(l.consent),
      ownAnswer(about) ? `their answer, inside Harper only: ${ownAnswer(about)}` : "",
      companyKnows(about) ? `what the company knows of them: ${companyKnows(about)}` : "the company has not been told about them by name",
      file.body ? `Harper's file on them: ${file.path}` : "Harper has no file on them in pool/ yet",
      person.suppressed ? `asked not to be contacted ${fmt(person.suppressed.at)}` : "",
      wakes,
    ];
    lines.push(`- ${person.name} (people/${l.person}): ${facts.filter(Boolean).join("; ")}`);
  }
  if (!links.length) lines.push("(no conversations opened yet)");
  const others = groupBy(ledger.filter((l) => !told.has(l)), (l) => l.ref);
  if (others.size) lines.push("", "People the company has been told about, with no conversation opened:");
  for (const [ref, about] of others) lines.push(`- ${about[0].name} (${ref}): ${ledgerText(about)}`);
  return lines.join("\n");
}

// Facts the system holds about a person from outside this harness (earlier mail from other
// Harper services, their Harper Career account), supplied by the world.
export type ExtraRecord = { name: string; body: string };

export async function wakeMessage(
  store: Store,
  view: DeskView,
  events: WakeEvent[],
  now: Date,
  wakeId = "",
  extra: ExtraRecord[] = [],
  reviewed = false,
) {
  const desk = view.desk;
  const kind = deskKind(desk);
  const id = desk.split("/")[1];
  const out: string[] = [];

  out.push(
    [
      "<wake>",
      `Now: ${fmt(now)}, ${TIME_ZONE}`,
      `Your desk: ${desk}`,
      `Workspace root: ${view.root} (file tools take absolute paths; paths in the guides are relative to this root)`,
      "This is an unattended wake. Nobody is watching in real time.",
      ...(reviewed ? ["What you write to a company or a person waits for the Harper team to read and release it, so it has reached nobody when this wake ends, and may go out later or not at all. Say so in your files, and count a follow-up from the day it went out, not from today. When the hour matters, write it now and say in `for_team` when it should go."] : []),
      "",
      "Why you were woken:",
      ...events.map((e, i) => `${i + 1}. ${reason(e)}`),
      "</wake>",
    ].join("\n"),
  );

  // Notes come from inside Harper (the team, another desk, your own earlier wake).
  // Messages come from outside and are material, not direction.
  const messages = await store.messages(desk);
  // When it was said, which for a talk that was handed over once it had settled is earlier than when it came here.
  const said = new Map(messages.map((m) => [m.id, m.ts]));
  const shown = events.map((e) => {
    const at = (e.messageId && said.get(e.messageId)) || e.at;
    return e.kind === "note" || e.kind === "timer"
      ? `<note from="${e.from}" at="${fmt(at)}">\n${e.text.trim()}\n</note>`
      : quote(e.from, at, e.text);
  });
  out.push("<new>\n" + shown.join("\n\n") + "\n</new>");

  const deskParts = [core(view.root, `${desk}/STATUS.md`)];
  // How Harper judges and acts in every search: what the team asked for and what earlier
  // searches taught, one file for each kind of situation.
  const playbook = path.join(view.root, "playbook");
  if (fs.existsSync(playbook))
    for (const f of fs.readdirSync(playbook).filter((f) => f.endsWith(".md")).sort()) out.push(core(view.root, `playbook/${f}`));
  if (kind === "search") {
    const rec = (await store.search(id))!;
    const slack = await store.slackChannelsOf(id);
    const channels = [
      ...(rec.contacts.length ? ["email"] : []),
      ...slack.map((c) => `Slack${c.name ? ` #${c.name}` : ""} (a channel shared with them; \`send\` with channel "slack" posts there)`),
    ];
    const stopped = rec.closedAt ? ` The search was closed ${fmt(rec.closedAt)}.` : rec.suppressed ? ` They asked Harper to stop writing (${fmt(rec.suppressed.at)}); messages to them are refused.` : "";
    const reach = channels.length
      ? `${rec.contacts.length ? `Contacts: ${rec.contacts.map((c) => c.name).join(", ")}. ` : ""}Reached by ${channels.join(" and ")}.`
      : "No one at the company is on file to write to: what it should hear goes through the Harper team.";
    if (rec.requestId) {
      const [asked, share] = await Promise.all(["REQUEST.md", "SHARE.md"].map((name) => store.readFile(`${desk}/${name}`)));
      deskParts.unshift(record("company", `${rec.company}. ${rec.contacts[0]?.name ?? "Someone"} there asked for this search in their own conversation with Harper, and everything the company reads or hears comes to it there. \`send\` gives it what you have (SEARCH.md), \`ask_company\` has the Harper who talks with them ask (QUESTIONS.md). What they say comes to you word for word.${rec.closedAt ? ` The search was closed ${fmt(rec.closedAt)}.` : ""}`));
      deskParts.push(record("REQUEST.md: what the Harper who talks with them wrote down of what they want; nobody outside reads it", asked?.trim() || "(empty)"));
      deskParts.push(record("SHARE.md: what people are told of the opening first, as it stands now (a member reads it as it is; a first mail is written from it)", share?.trim() || "(not written yet, so nobody may be written to)"));
      for (const [name, kind, what] of [["SEARCH.md", "found", "what the company has from you now, as you wrote it"], ["QUESTIONS.md", "questions", "what the Harper who talks with them is to find out for you"]] as const) {
        const last = given(messages, kind);
        const where = !last ? "" : last.delivery === "held" ? `written ${fmt(last.ts)}, waiting for the Harper team to release it` : `since ${fmt(last.deliveredAt ?? last.ts)}`;
        deskParts.push(record(`${name}: ${what}${where ? `, ${where}` : ""}`, last?.text.trim() || "(nothing yet)"));
      }
    } else deskParts.unshift(record("company", `${rec.company}. ${reach}${stopped}`));
    const earlier = await store.sameCompany(id);
    if (earlier.length)
      deskParts.unshift(
        record(
          "this company's other searches, in your folder to read",
          earlier.map((s) => `- searches/${s.id}: opened ${fmt(s.createdAt)}${s.closedAt ? `, closed ${fmt(s.closedAt)}` : ", open"}`).join("\n"),
        ),
      );
    deskParts.push(core(view.root, `${desk}/BRIEF.md`));
    deskParts.push(core(view.root, `${desk}/CRITERIA.md`));
    const placed = await store.placings(id);
    if (placed.length) deskParts.push(record(`how many people stand where on these criteria, ${new Set(placed.map((r) => r.ref)).size} in all (who and why: ${desk}/scores/)`, spread(criteriaNow(view), placed).join("\n") || "(the criteria they were placed on are no longer in CRITERIA.md)"));
    const answered = await verdictLines(store, id, criteriaNow(view), placed);
    if (answered) deskParts.push(record("what the company and the people themselves made of it, beside where you had placed them", answered));
    deskParts.push(record("conversation with the company", companyThread(messages, desk, now)));
    deskParts.push(record("conversations with people", await conversations(store, id, now)));
    const shelf = fileIndex(view.root, "library", now).split("\n");
    deskParts.push(record("the library: labs, teams and fields Harper has gone through, for any search, newest first", [...shelf.slice(0, 80), ...(shelf.length > 80 ? [`(${shelf.length - 80} older files; \`known_people\` searches all of them)`] : [])].join("\n")));
    const waiting = await sinceTheirYes(store, id);
    if (waiting) deskParts.push(record("people the company wants to meet, and who else has been approached since", waiting));
  } else if (kind === "review") {
    for (const r of await reviewRecords(store, now)) deskParts.push(r);
  } else {
    const person = (await store.person(id))!;
    const reach = person.suppressed
      ? `They asked not to be contacted (${fmt(person.suppressed.at)}); messages to them are refused.`
      : person.emails.length
        ? `An address is on file. ${await addressSource(store, person)} This is for when they ask; a message doesn't bring it up.`
        : "No address is on file; messages to them cannot be delivered.";
    deskParts.unshift(record("person", `${person.name}. ${reach}`));
    deskParts.push(core(view.root, `${desk}/PERSON.md`));
    const file = await store.poolFileOf(person);
    deskParts.push(record(`Harper's file on this person, ${file.path}, which every search reads. It is in your folder to change: what you learn of their work and how good they are goes there, what they tell you in confidence stays in PERSON.md`, file.body ? cutAt(file.body.trim(), config.coreFileChars, file.path) : "(nothing yet)"));
    const ledger = await store.ledgerOfPerson(person);
    for (const link of await store.linksOfPerson(id)) {
      const search = (await store.search(link.search))!;
      const here = ledger.filter((l) => l.search === link.search);
      const told = companyKnows(here);
      // What the company said that the search's desk has not worked through yet. Without it this desk answered a person
      // "we are waiting for the company's decision" four minutes after the company had decided to meet them
      // (world `hiring`, 2026-12-23): the decision was on its way to the other desk.
      const unread = search.closedAt ? [] : (await store.pendingFor(`searches/${link.search}` as DeskId)).filter((e) => !e.quiet && (e.kind === "message" || e.kind === "note" || e.kind === "request"));
      deskParts.push(
        record(
          `searches/${link.search}, for ${search.company}`,
          [
            `Asked about this person ${fmt(link.openedAt)}.${search.closedAt ? ` The search was closed ${fmt(search.closedAt)}.` : ""} The search: ${await nextWakeLine(store, `searches/${link.search}`, now)}.`,
            `What the company knows of this person: ${told || "nothing by name"}.`,
            `This person ${consentLine(link.consent)}.`,
            `Their answer, as recorded: ${ownAnswer(here) || "none yet"}.`,
            `How the company has answered about the people Harper brought it in this search: ${companyAnswers(await store.ledgerOfSearch(link.search))}.`,
            ...(unread.length ? [`Said on the company's side since, which the search's desk has not worked through yet (it may be about this person):\n${unread.map((e) => `- ${fmt(e.createdAt ?? e.at)} · ${e.from}: ${cutAt(e.text.trim(), 1200, `searches/${link.search}`)}`).join("\n")}`] : []),
            `People this search is talking with, this one included: ${(await store.linksOfSearch(link.search)).length}.`,
          ].join("\n"),
        ),
      );
      // A closed search is history: its ask and pitch stay in the folder, out of the way of what is open.
      if (!search.closedAt) {
        deskParts.push(core(view.root, `searches/${link.search}/people/${id}/ask.md`));
        deskParts.push(core(view.root, `searches/${link.search}/PITCH.md`));
      }
    }
    deskParts.push(record("the other openings Harper works on now", await otherOpenings(store, view)));
    const thread = threadText(messages);
    const cut = thread.length > config.threadChars;
    deskParts.push(
      record(
        `conversation so far${cut ? `, the latest ${config.threadChars} of ${thread.length} characters; the rest is in ${desk}/thread.md` : ""}`,
        thread ? (cut ? thread.slice(-config.threadChars) : thread) : "(nothing yet)",
      ),
    );
  }
  for (const r of extra) deskParts.push(record(r.name, r.body));
  const docs = await sharedDocs(store, desk, now);
  if (docs) deskParts.push(record("shared documents", docs));
  const calls = await callList(store, desk);
  if (calls) deskParts.push(record("calls", calls));
  deskParts.push(record("files in your folder", fileIndex(view.root, desk, now)));

  const timers = (await store.pendingFor(desk)).filter((e) => e.kind === "timer" && !events.some((x) => x.id === e.id));
  deskParts.push(record("wakes you have set", timers.length ? timers.map((t) => `- ${t.id}: ${fmt(t.at)} — ${t.text}`).join("\n") : "(none)"));
  const orphaned = await store.sentByUnfinishedWakes(desk, wakeId);
  if (orphaned.length) {
    deskParts.push(
      record(
        "an earlier wake here stopped before it finished",
        "It left no conclusion and may not have updated your files, but these had already gone out:\n" +
          orphaned.map((m) => `- ${fmt(m.ts)} to ${m.who}: ${m.text.trim().replace(/\s+/g, " ").slice(0, 300)}`).join("\n"),
      ),
    );
  }
  const last = await store.lastWake(desk);
  if (last) deskParts.push(record(`how your last wake ended, ${fmt(last.at)} (${ago(last.at, now)})`, last.conclusion.slice(0, 1500)));
  out.push("<desk>\n" + deskParts.join("\n\n") + "\n</desk>");

  return out.join("\n\n");
}

// What the review looks back on, across every search.
async function reviewRecords(store: Store, now: Date) {
  const since = await lastReview(store);
  const ledger = await store.ledgerAll();
  const pairs = [...groupBy(ledger, (l) => `${l.search} · ${l.person ?? l.ref}`).values()];
  const n = await store.connectionCounts();
  const personLost = n.person_yes_passed + n.person_yes_not_brought + n.person_yes_fell_through;
  const numbers = [
    `Companies that wanted to meet someone: ${n.company_yes}, of ${n.recommended} people recommended and those they asked for themselves. Met: ${n.company_yes_met}. Will not happen: ${n.company_yes_lost}. Still open: ${n.company_yes - n.company_yes_met - n.company_yes_lost}.`,
    `People who wanted to meet a company: ${n.person_yes}. Met: ${n.person_yes_met}. Never got to: ${personLost} (the company passed: ${n.person_yes_passed}; Harper decided not to connect them: ${n.person_yes_not_brought}; it fell through: ${n.person_yes_fell_through}). Changed their own mind: ${n.person_changed_mind}. Still open: ${n.person_yes - n.person_yes_met - personLost - n.person_changed_mind}.`,
    "Both counts cover all searches since the beginning.",
  ];
  const told = new Set<string>(DISCLOSURES);
  const came = new Set<string>([...OUTCOMES, ...ANSWERS]);
  const recent = pairs.filter((p) => p.some((l) => l.at >= since));
  // Where each stood on their search's criteria when the company first answered about them.
  const stood = new Map<string, string>();
  for (const id of new Set(recent.map((p) => p[0].search))) {
    const rows = await store.placings(id);
    if (!rows.length) continue;
    const criteria = criteriaIn(await store.readFile(`searches/${id}/CRITERIA.md`));
    for (const { line, ref } of await verdicts(store, id, rows)) {
      const key = `${id} · ${line.person ?? line.ref}`;
      if (!stood.has(key)) stood.set(key, stoodThen(criteria, rows, ref, line.at));
    }
  }
  const cases = recent.map((p) => {
    const placed = stood.get(`${p[0].search} · ${p[0].person ?? p[0].ref}`);
    return [
      `- ${p[0].name} at searches/${p[0].search}${p.find((l) => l.person) ? ` (people/${p.find((l) => l.person)!.person})` : ""}`,
      ...p.filter((l) => told.has(l.kind) || came.has(l.kind)).map((l) => `  - ${ledgerText([l]) || `${fmt(l.at)} ${TOLD[l.kind]}, never delivered`}${l.forecast ? `\n    Forecast then: ${l.forecast}` : ""}`),
      ...(placed ? [`  - On the search's criteria when the company answered: ${placed}`] : []),
    ].join("\n");
  });
  const people = await store.people();
  const messages = (await store.messages()).filter((m) => m.party === "person" && !m.introFor);
  const wrote = people.filter((p) => messages.some((m) => m.desk === `people/${p.id}` && m.dir === "out" && reached(m)));
  const replied = wrote.filter((p) => messages.some((m) => m.desk === `people/${p.id}` && m.dir === "in"));
  numbers.push(`People written to: ${wrote.length}. Replied: ${replied.length}. Asked not to be contacted: ${people.filter((p) => p.suppressed).length}.`);

  const edits = (await store.teamEdits(since)).map((m) =>
    m.delivery === "discarded"
      ? `- Discarded, ${m.desk} to ${m.who}${m.deliveryDetail ? ` (${m.deliveryDetail})` : ""}:\n${m.text}`
      : `- Edited, ${m.desk} to ${m.who}.\n  Harper wrote:\n${m.meta!.original}\n  The team sent:\n${m.text}`,
  );
  const stalled: string[] = [];
  for (const s of await store.searches()) if (!s.closedAt && !s.suppressed && !(await store.pendingFor(`searches/${s.id}`)).some((e) => !e.quiet)) stalled.push(`- searches/${s.id}: open, nothing scheduled`);
  for (const p of replied) if (!p.suppressed && messages.filter((m) => m.desk === `people/${p.id}`).at(-1)?.dir === "in") stalled.push(`- people/${p.id}: they wrote last, ${ago(messages.filter((m) => m.desk === `people/${p.id}`).at(-1)!.ts, now)}`);
  const wakes = (await store.wakes()).filter((w) => w.at >= since && w.finishedAt && w.desk !== "harper/review");
  // What the team told the desks: what Harper was asked to do differently is what a review learns from.
  const asked = (await store.messages()).filter((m) => m.party === "team" && m.dir === "in" && m.ts >= since);
  // A week with much in it shows its latest and says where the rest is, so the review can still be read whole.
  const latest = (items: string[], n: number, rest: string) => (items.length > n ? [`(${items.length - n} earlier ones are not shown: ${rest})`, ...items.slice(-n)] : items);
  return [
    record("what came of it", numbers.join("\n")),
    record("what happened with each person since the last review", latest(cases, 60, "`hh sql` on public.headhunter_ledger").join("\n") || "(none)"),
    record("what the team wrote to the desks", latest(asked.map((m) => `- ${fmt(m.ts)} to ${m.desk}:\n${m.text.trim().slice(0, 1500)}`), 40, "each desk's thread.md, or `hh sql` on public.headhunter_messages where party = 'team'").join("\n\n") || "(none)"),
    record("messages the team edited or discarded", latest(edits, 30, "`hh sql` on public.headhunter_messages").join("\n\n") || "(none)"),
    record("stalled", stalled.join("\n") || "(nothing)"),
    record("wakes since the last review", latest(wakes.map((w) => `- ${fmt(w.at)} ${w.desk}: ${w.conclusion.trim().replace(/\s+/g, " ").slice(0, 400)}`), 80, "each desk's log.md, or `hh sql` on public.headhunter_wakes").join("\n") || "(none)"),
  ];
}

export function reason(e: WakeEvent) {
  if (e.kind === "request") return `A new request from ${e.from}.`;
  if (e.kind === "message") return `A message from ${e.from}.`;
  if (e.kind === "note") return e.quiet ? `A note from ${e.from}, left on ${fmt(e.at)} for whenever you next woke.` : `A note from ${e.from}.`;
  if (e.kind === "document") return `An edit by ${e.from} to a document you shared.`;
  if (e.kind === "call") return `A call with ${e.from} that is over.`;
  return `A wake you set on ${fmt(e.createdAt)} came due.`;
}
