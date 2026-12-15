// Everything the model reads at the start of a wake is assembled here, so the whole
// input can be printed and inspected (`hh render`).
import fs from "node:fs";
import path from "node:path";
import { ago, fmt } from "./clock.js";
import { config, DESK_SRC, TIME_ZONE } from "./config.js";
import type { DeskView } from "./files.js";
import type { Consent, DeskId, Message, PersonRec, Store, WakeEvent } from "./store.js";

export const deskKind = (desk: DeskId) => (desk.startsWith("searches/") ? "search" : "person");

type Skill = { name: string; description: string; body: string };

export function loadSkills(): Skill[] {
  const dir = path.join(DESK_SRC, "skills");
  return fs
    .readdirSync(dir)
    .sort()
    .map((name) => {
      const raw = fs.readFileSync(path.join(dir, name, "SKILL.md"), "utf8");
      const front = raw.match(/^---\n([\s\S]*?)\n---\n/);
      const description = front?.[1].match(/^description:\s*"?(.*?)"?\s*$/m)?.[1] ?? "";
      return { name, description, body: raw.slice(front?.[0].length ?? 0).trim() };
    });
}

// Identical for every wake of a desk kind, so the provider can cache it. Nothing that
// changes between wakes (time, events, files) belongs here.
export function systemPrompt(kind: "search" | "person") {
  const read = (file: string) => fs.readFileSync(path.join(DESK_SRC, file), "utf8").trim();
  const index = loadSkills()
    .map((s) => `- ${s.name} (desk/skills/${s.name}/SKILL.md): ${s.description}`)
    .join("\n");
  return [read("HARPER.md"), read(kind === "search" ? "SEARCH.md" : "PERSON.md"), `# Skills\n\n${index}`].join("\n\n---\n\n");
}

// Which skill bodies go in from the start, because the runner already knows the kind of work.
async function preload(store: Store, desk: DeskId, events: WakeEvent[]) {
  const messages = await store.messages(desk);
  if (deskKind(desk) === "search") {
    if (events.some((e) => e.kind === "request")) return ["intake", "company-research"];
    return messages.length === 0 ? ["company-outreach", "company-research"] : [];
  }
  const wroteBefore = messages.some((m) => m.dir === "out" && m.party === "person");
  return wroteBefore ? ["candidate-conversation"] : ["first-contact"];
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

// Where the conversation with the company stands, so that a wake caused by something
// else still knows what the company is already holding.
function companyThread(messages: Message[], desk: DeskId, now: Date) {
  const msgs = messages.filter((m) => m.party === "client" && (m.dir === "in" || reached(m)));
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
const reached = (m: Message) => !m.delivery || ["sent", "queued", "sending"].includes(m.delivery);

function fileIndex(root: string, dir: string, now: Date) {
  const rows: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(child);
      else {
        const stat = fs.statSync(path.join(root, child));
        rows.push(`${child} · ${stat.size} bytes · changed ${ago(stat.mtime, now)}`);
      }
    }
  };
  if (fs.existsSync(path.join(root, dir))) walk(dir);
  return rows.length ? rows.join("\n") : "(empty)";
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

export function threadText(messages: Message[]) {
  return messages
    .map((m) => {
      const who = m.dir === "out" ? `Harper → ${m.who}` : m.who;
      const tags = [m.channel, m.subject ? `subject: ${m.subject}` : "", m.delivery && deliveryNote[m.delivery] ? deliveryNote[m.delivery] : ""];
      return quote(who, m.ts, m.text, ` via="${tags.filter(Boolean).join("; ")}"`);
    })
    .join("\n\n");
}

// System-record files inside the desk folder, written for each wake.
export async function writeSystemFiles(store: Store, view: Pick<DeskView, "root" | "desk">, now: Date) {
  const dir = path.join(view.root, view.desk);
  fs.mkdirSync(dir, { recursive: true });
  const header = "<!-- System record. Written by the system; edits are discarded. -->\n\n";
  fs.writeFileSync(path.join(dir, "thread.md"), header + (threadText(await store.messages(view.desk)) || "(no messages yet)") + "\n");
  if (deskKind(view.desk) === "search") {
    fs.writeFileSync(path.join(dir, "conversations.md"), header + (await conversations(store, view.desk.split("/")[1], now)) + "\n");
  }
  fs.writeFileSync(path.join(dir, "log.md"), header + ((await wakeLog(store, view.desk)) || "(no earlier wakes)") + "\n");
}

// The desk's history, newest first, so that STATUS.md only has to hold the present.
async function wakeLog(store: Store, desk: DeskId) {
  const outward = new Set(["send", "ask_team", "introduce", "open_conversation", "tell", "record_consent", "stop_contact", "research"]);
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

// What the person agreed the company may hear, as recorded by their Harper.
function consentLine(consent?: Consent) {
  if (!consent) return "has not agreed that the company may hear anything about them";
  const scope = consent.named ? "agreed that the company may learn who they are" : "agreed to something being passed on without their name";
  return `${scope} (${fmt(consent.at)}): "${consent.agreed}"`;
}

// Where the system got the address it writes to, so that Harper can answer the person who
// wonders. The contact lookup keeps only personal addresses (live/contacts.ts).
const ADDRESS_SOURCES: Record<string, string> = {
  "harper-people-data": "It is their personal address, from Harper's people data: professional information gathered from public sources.",
  treg: "It is their personal address, found from their public profile through a contact-data provider.",
};

async function addressSource(store: Store, person: PersonRec) {
  for (const ref of person.refs) {
    const found = (await store.lookups(ref)).find((l) => l.found);
    if (found) return ADDRESS_SOURCES[found.source] ?? "";
  }
  return "";
}

// When another desk's Harper will next wake by itself (its own timer, or a note that wakes it).
// A desk leaving a note uses this to judge whether that Harper needs waking now.
export async function nextWakeLine(store: Store, desk: string) {
  const next = (await store.pendingFor(desk as DeskId)).find((e) => !e.quiet);
  return next ? `its Harper next wakes ${fmt(next.at)}` : "its Harper has no wake set";
}

async function conversations(store: Store, search: string, now: Date) {
  const links = await store.linksOfSearch(search);
  if (!links.length) return "(no conversations opened yet)";
  const lines: string[] = [];
  for (const l of links) {
    const person = (await store.person(l.person))!;
    const msgs = (await store.messages(`people/${l.person}`)).filter((m) => m.party === "person" && (m.dir === "in" || reached(m)));
    const last = (dir: "in" | "out") => msgs.filter((m) => m.dir === dir).at(-1);
    const out = last("out");
    const inn = last("in");
    const facts = [
      `opened ${fmt(l.openedAt)}`,
      out ? `Harper last wrote ${fmt(out.ts)} (${ago(out.ts, now)})` : "Harper has not written yet",
      inn ? `they last wrote ${fmt(inn.ts)} (${ago(inn.ts, now)})` : "no reply yet",
      consentLine(l.consent),
      person.suppressed ? `asked not to be contacted ${fmt(person.suppressed.at)}` : "",
      await nextWakeLine(store, `people/${l.person}`),
    ];
    lines.push(`- ${person.name} (people/${l.person}): ${facts.filter(Boolean).join("; ")}`);
  }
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
      "This is an unattended wake. Nobody is watching in real time or waiting to approve anything.",
      "",
      "Why you were woken:",
      ...events.map((e, i) => `${i + 1}. ${reason(e)}`),
      "</wake>",
    ].join("\n"),
  );

  // Notes come from inside Harper (the team, another desk, your own earlier wake).
  // Messages come from outside and are material, not direction.
  const shown = events.map((e) =>
    e.kind === "note" || e.kind === "timer"
      ? `<note from="${e.from}" at="${fmt(e.at)}">\n${e.text.trim()}\n</note>`
      : quote(e.from, e.at, e.text),
  );
  out.push("<new>\n" + shown.join("\n\n") + "\n</new>");

  const messages = await store.messages(desk);
  const deskParts = [core(view.root, `${desk}/STATUS.md`)];
  if (kind === "search") {
    const rec = (await store.search(id))!;
    const slack = await store.slackChannelsOf(id);
    const channels = [
      "email",
      ...slack.map((c) => `Slack${c.name ? ` #${c.name}` : ""} (a channel shared with them; \`send\` with channel "slack" posts there)`),
    ];
    const stopped = rec.suppressed ? ` They asked Harper to stop writing (${fmt(rec.suppressed.at)}); messages to them are refused.` : "";
    deskParts.unshift(record("company", `${rec.company}. Contacts: ${rec.contacts.map((c) => c.name).join(", ")}. Reached by ${channels.join(" and ")}.${stopped}`));
    deskParts.push(core(view.root, `${desk}/BRIEF.md`));
    deskParts.push(record("conversation with the company", companyThread(messages, desk, now)));
    deskParts.push(record("conversations with people", await conversations(store, id, now)));
  } else {
    const person = (await store.person(id))!;
    const reach = person.suppressed
      ? `They asked not to be contacted (${fmt(person.suppressed.at)}); messages to them are refused.`
      : person.emails.length
        ? `An address is on file. ${await addressSource(store, person)}`.trim()
        : "No address is on file; messages to them cannot be delivered.";
    deskParts.unshift(record("person", `${person.name}. ${reach}`));
    deskParts.push(core(view.root, `${desk}/PERSON.md`));
    for (const link of await store.linksOfPerson(id)) {
      const searchWake = await nextWakeLine(store, `searches/${link.search}`);
      deskParts.push(
        record(`ask from searches/${link.search}`, `Opened ${fmt(link.openedAt)}. This person ${consentLine(link.consent)}. The search: ${searchWake}.`),
      );
      deskParts.push(core(view.root, `searches/${link.search}/people/${id}/ask.md`));
      deskParts.push(core(view.root, `searches/${link.search}/PITCH.md`));
    }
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

  const skills = loadSkills();
  for (const name of await preload(store, desk, events)) {
    const skill = skills.find((s) => s.name === name);
    if (skill) out.push(`<skill name="${name}">\n${skill.body}\n</skill>`);
  }
  return out.join("\n\n");
}

export function reason(e: WakeEvent) {
  if (e.kind === "request") return `A new request from ${e.from}.`;
  if (e.kind === "message") return `A message from ${e.from}.`;
  if (e.kind === "note") return e.quiet ? `A note from ${e.from}, left on ${fmt(e.at)} for whenever you next woke.` : `A note from ${e.from}.`;
  return `A wake you set on ${fmt(e.createdAt)} came due.`;
}
