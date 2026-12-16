// A closed world for end-to-end tests: an invented company, invented people with `.test`
// addresses. A Claude Code session is Harper (`hh next <world>`), and another one, that has
// never seen Harper's work, plays whoever was written to (`hh play <world>`). Time is virtual,
// so "I'll follow up in four days" takes seconds. Nothing leaves the machine.
import fs from "node:fs";
import path from "node:path";
import { docsOf, saveDoc } from "../../src/lib/headhunter/shared.js";
import { type Clock, fmt } from "./clock.js";
import { TIME_ZONE } from "./config.js";
import { ingest } from "./harness.js";
import type { DispatchResult } from "./outbox.js";
import { isReport, threadText } from "./render.js";
import type { DeskId, Message, Party, Store } from "./store.js";
import type { World } from "./tools.js";
import type { Harness } from "./wake.js";

export type WorldFile = {
  start: string;
  company: { name: string; contacts: { name: string; email: string }[] };
  request: string;
  people: { id: string; name: string; profile: string; email: string }[];
};

// Someone who has been written to and has not yet been played.
type Unplayed = { id: string; desk: DeskId; party: Party; at: Date };
type Arrival = { at: Date; desk: DeskId; party: Party; who: string; text: string; doc?: { id: string; version: number } };

export class SimWorld implements World {
  readonly file: WorldFile;
  readonly holdsOutbound = false;
  arrivals: Arrival[] = [];
  unplayed: Unplayed[] = [];

  constructor(readonly dir: string, private clock: Clock) {
    this.file = JSON.parse(fs.readFileSync(path.join(dir, "world.json"), "utf8"));
  }

  async dispatch(msg: Message): Promise<DispatchResult> {
    return { delivery: "sent", rfcMessageId: `<${msg.id}@sim.test>` };
  }

  // Every address in this world plays one from Harper's own people data.
  async lookupContact(name: string, profile: string, store: Store, at: Date) {
    const ref = profile.toLowerCase();
    const hit = this.file.people.find((p) => ref.includes(p.id) || p.name === name.trim());
    if (hit) await store.recordLookup({ ref: profile, name, source: "harper-people-data", found: true, costUsd: 0, at: at.toISOString() });
    return hit ? [hit.email] : [];
  }

  async optedOut() {
    return null;
  }
  async personRecords() {
    return [];
  }
  async priorContact() {
    return null;
  }
  async careerAccount() {
    return null;
  }

  // Whoever plays someone answers in writing, so there is nobody to talk with in a call.
  async openMeetRoom(): Promise<string> {
    throw new Error("calls cannot be held in this setting");
  }

  get sources() {
    return [
      "# What you can use",
      `A directory of public material: company pages, news, and public professional profiles under \`people/\`. It is everything that is publicly known in this setting; there is no other web. Start with \`${path.join(this.dir, "public")}\` (Glob and Grep take it as \`path\`).`,
      "Each profile gives the person's public profile link. Report that link for anyone you name, so Harper can refer to them.",
    ].join("\n\n");
  }

  // After a wake: everyone who was written to is waiting to be played.
  async react(h: Harness, wakeIds: string[]) {
    const batch = (await Promise.all(wakeIds.map((id) => h.store.messagesOfWake(id)))).flat().filter((m) => m.delivery === "sent" && !isReport(m));
    const targets = new Map<string, { desk: DeskId; party: Party; at: Date }>();
    for (const m of batch) {
      targets.set(`${m.desk}|${m.party}`, { desk: m.desk, party: m.party, at: new Date(m.ts) });
      if (m.introFor) targets.set(`${m.introFor}|person`, { desk: m.introFor, party: "person", at: new Date(m.ts) });
    }
    for (const t of targets.values()) {
      if (!(await this.persona(h.store, t.desk, t.party))) continue;
      this.unplayed = this.unplayed.filter((u) => u.desk !== t.desk || u.party !== t.party);
      this.unplayed.push({ id: await h.store.nextId("p"), ...t });
    }
  }

  private async persona(store: Store, desk: DeskId, party: Party) {
    const id = desk.split("/")[1];
    const search = party === "client" ? await store.search(id) : undefined;
    const person = party === "person" ? await store.person(id) : undefined;
    // A person's desk may be named anything; the address is what ties it to the world file.
    const worldPerson = person ? this.file.people.find((p) => person.emails.includes(p.email)) : undefined;
    const personaFile = party === "client" ? "private/client.md" : party === "team" ? "private/team.md" : `private/people/${worldPerson?.id}.md`;
    const personaPath = path.join(this.dir, personaFile);
    if (!fs.existsSync(personaPath)) return null;
    const who = party === "client" ? `${search!.contacts[0].name} (${search!.company})` : party === "team" ? "Harper team" : person!.name;
    return { who, text: fs.readFileSync(personaPath, "utf8").trim() };
  }

  // What whoever plays this person reads: who they are and the conversation, nothing of Harper's.
  async script(store: Store, { desk, party, at }: Unplayed) {
    // An introduction is filed under the search but is part of the person's thread too.
    const thread = threadText((await store.messages(desk)).filter((m) => m.party === party || (party === "person" && m.introFor === desk)));
    const waiting = this.arrivals.filter((a) => a.desk === desk && a.party === party);
    const docs = party === "team" ? [] : (await docsOf(store.query, desk)).filter((d) => thread.includes(`{doc:${d.id}}`));

    return [
      "You are playing a person in a closed simulation that tests an AI called Harper, which connects people with companies. Everyone in it is invented. Stay in character and react the way this person really would, including by ignoring the message, answering curtly, asking for what is missing, or saying no. Do not be more cooperative, articulate or forthcoming than this person would be. Write in the language this person would write in.",
      `# Who you are\n\n${(await this.persona(store, desk, party))!.text}`,
      "# How to answer\n\nThe first line is either `NO REPLY` or `REPLY AFTER <number><m|h|d>` (how long this person would take to answer, e.g. `REPLY AFTER 5h`). If you reply, leave a blank line and then write only the text of the message this person sends. This person speaks again only when someone writes to them, so when they would check something and come back, let the time cover the checking and write the message they send once they know.",
      docs.length
        ? `# Documents you were sent\n\nWhere a message says {doc:…} there is a link to a plain page this person can open, edit and save. If they would do that, end your answer with a line \`=== <id>\` and below it the whole document as they leave it. They can do it with a message, or with no message: then the first line is still \`REPLY AFTER …\` and the line \`=== <id>\` follows directly.\n\n${docs.map((d) => `=== ${d.id} (${d.title})\n${d.body}`).join("\n\n")}`
        : "",
      "# Now",
      `It is ${fmt(at)}, ${TIME_ZONE}. The conversation so far, oldest first:`,
      thread,
      waiting.length ? `You have already written this reply, which is on its way and will arrive ${fmt(waiting[0].at)}:\n${waiting[0].text}\nAnswer NO REPLY unless the newest message changes what you would say.` : "",
      "Decide how this person reacts to the newest message.",
    ].filter(Boolean).join("\n\n");
  }

  async played(store: Store, u: Unplayed, answer: string) {
    const reply = answer.trim().match(/^REPLY AFTER\s+(\d+)\s*([mhd])\s*\n+([\s\S]+)$/i);
    if (!reply && !/^NO REPLY\b/i.test(answer.trim())) throw new Error("Not taken: the first line is `NO REPLY` or `REPLY AFTER <number><m|h|d>`, then a blank line and the message.");
    this.unplayed = this.unplayed.filter((x) => x.id !== u.id);
    if (!reply) return null;
    const ms = Number(reply[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[reply[2].toLowerCase() as "m" | "h" | "d"];
    const at = new Date(u.at.getTime() + ms);
    const who = (await this.persona(store, u.desk, u.party))!.who;
    const [message, ...edits] = `\n${reply[3]}`.split(/\n=== /);
    const docs = await docsOf(store.query, u.desk);
    for (const e of edits) {
      const doc = docs.find((d) => d.id === e.split(/\s/)[0]);
      if (!doc) throw new Error(`There is no document ${e.split(/\s/)[0]} in this conversation.`);
      this.arrivals.push({ at, desk: u.desk, party: u.party, who, text: e.slice(e.indexOf("\n") + 1).trim(), doc: { id: doc.id, version: doc.version } });
    }
    if (message.trim()) this.arrivals.push({ at, desk: u.desk, party: u.party, who, text: message.trim() });
    return at;
  }

  nextArrival() {
    return this.arrivals.length ? new Date(Math.min(...this.arrivals.map((a) => a.at.getTime()))) : null;
  }

  // Replies whose time has come reach their desks.
  async land(h: Harness) {
    const now = this.clock.now().getTime();
    const due = this.arrivals.filter((a) => a.at.getTime() <= now).sort((a, b) => a.at.getTime() - b.at.getTime());
    this.arrivals = this.arrivals.filter((a) => a.at.getTime() > now);
    for (const a of due) {
      if (a.doc) await h.store.inTx((query) => saveDoc(query, a.doc!.id, { body: a.text, version: a.doc!.version, shared: false }, a.at));
      else await ingest(h, a.desk, a.party, a.who, a.text, a.at);
    }
    return due.length;
  }
}
