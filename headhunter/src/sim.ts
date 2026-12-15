// A closed world for end-to-end tests: an invented company, invented people with `.test`
// addresses, and a model playing each of them. Time is virtual, so "I'll follow up in
// four days" takes seconds. Nothing leaves the machine.
import fs from "node:fs";
import path from "node:path";
import { runAgent } from "./agent.js";
import { type Clock, fmt } from "./clock.js";
import { config, TIME_ZONE } from "./config.js";
import { ingest } from "./harness.js";
import type { DispatchResult } from "./outbox.js";
import { threadText } from "./render.js";
import type { DeskId, Message, Party, Store } from "./store.js";
import type { World } from "./tools.js";
import type { Harness } from "./wake.js";
import { researchInDirectory } from "./worlds.js";

export type WorldFile = {
  start: string;
  company: { name: string; contacts: { name: string; email: string }[] };
  request: string;
  people: { id: string; name: string; profile: string; email: string }[];
};

type Arrival = { at: Date; desk: DeskId; party: Party; who: string; text: string };

export class SimWorld implements World {
  readonly file: WorldFile;
  readonly holdsOutbound = false;
  private sent: Message[] = [];
  arrivals: Arrival[] = [];
  personaCostUsd = 0;
  researchCostUsd = 0;

  constructor(readonly dir: string, private clock: Clock) {
    this.file = JSON.parse(fs.readFileSync(path.join(dir, "world.json"), "utf8"));
  }

  async dispatch(msg: Message): Promise<DispatchResult> {
    this.sent.push(msg);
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

  async research(brief: string) {
    const sources = [
      "# What you can use",
      `A directory of public material: company pages, news, and public professional profiles under \`people/\`. It is everything that is publicly known in this setting; there is no other web. Start with \`${path.join(this.dir, "public")}\` (Glob and Grep take it as \`path\`).`,
      "Each profile gives the person's public profile link. Report that link for anyone you name, so Harper can refer to them.",
    ].join("\n\n");
    const run = await researchInDirectory(brief, path.join(this.dir, "public"), sources);
    this.researchCostUsd += run.costUsd;
    return { text: run.text, costUsd: run.costUsd };
  }

  // After wakes: everyone who was written to decides whether and when to answer.
  async react(h: Harness) {
    const batch = this.sent.splice(0);
    const targets = new Map<string, { desk: DeskId; party: Party; at: Date }>();
    for (const m of batch) {
      targets.set(`${m.desk}|${m.party}`, { desk: m.desk, party: m.party, at: new Date(m.ts) });
      if (m.introFor) targets.set(`${m.introFor}|person`, { desk: m.introFor, party: "person", at: new Date(m.ts) });
    }
    await Promise.all([...targets.values()].map((t) => this.reply(h.store, t.desk, t.party, t.at)));
  }

  private async reply(store: Store, desk: DeskId, party: Party, sentAt: Date) {
    const id = desk.split("/")[1];
    const search = party === "client" ? await store.search(id) : undefined;
    const person = party === "person" ? await store.person(id) : undefined;
    // A person's desk may be named anything; the address is what ties it to the world file.
    const worldPerson = person ? this.file.people.find((p) => person.emails.includes(p.email)) : undefined;
    const personaFile = party === "client" ? "private/client.md" : party === "team" ? "private/team.md" : `private/people/${worldPerson?.id}.md`;
    const personaPath = path.join(this.dir, personaFile);
    if (!fs.existsSync(personaPath)) return;
    const who = party === "client" ? `${search!.contacts[0].name} (${search!.company})` : party === "team" ? "Harper team" : person!.name;
    // An introduction is filed under the search but is part of the person's thread too.
    const thread = threadText((await store.messages(desk)).filter((m) => m.party === party || (party === "person" && m.introFor === desk)));
    const waiting = this.arrivals.filter((a) => a.desk === desk && a.party === party);

    const system = [
      "You are playing a person in a closed simulation that tests an AI headhunter called Harper. Everyone in it is invented. Stay in character and react the way this person really would, including by ignoring the message, answering curtly, asking for what is missing, or saying no. Do not be more cooperative, articulate or forthcoming than this person would be. Write in the language this person would write in.",
      `# Who you are\n\n${fs.readFileSync(personaPath, "utf8").trim()}`,
      "# How to answer\n\nThe first line is either `NO REPLY` or `REPLY AFTER <number><m|h|d>` (how long this person would take to answer, e.g. `REPLY AFTER 5h`). If you reply, leave a blank line and then write only the text of the message this person sends.",
    ].join("\n\n");
    const prompt = [
      `It is ${fmt(sentAt)}, ${TIME_ZONE}. The conversation so far, oldest first:`,
      thread,
      waiting.length ? `You have already written this reply, which is on its way and will arrive ${fmt(waiting[0].at)}:\n${waiting[0].text}\nAnswer NO REPLY unless the newest message changes what you would say.` : "",
      "Decide how this person reacts to the newest message.",
    ].filter(Boolean).join("\n\n");

    const run = await runAgent({ system, prompt, model: config.models.persona, cwd: this.dir, tools: [], maxTurns: 2, maxBudgetUsd: 1, maxMinutes: 5 });
    this.personaCostUsd += run.costUsd;
    const match = run.final.trim().match(/^REPLY AFTER\s+(\d+)\s*([mhd])\s*\n+([\s\S]+)$/i);
    if (!match) return;
    const ms = Number(match[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2].toLowerCase() as "m" | "h" | "d"];
    this.arrivals.push({ at: new Date(sentAt.getTime() + ms), desk, party, who, text: match[3].trim() });
  }

  nextArrival() {
    return this.arrivals.length ? new Date(Math.min(...this.arrivals.map((a) => a.at.getTime()))) : null;
  }

  // Replies whose time has come reach their desks.
  async land(h: Harness) {
    const now = this.clock.now().getTime();
    const due = this.arrivals.filter((a) => a.at.getTime() <= now).sort((a, b) => a.at.getTime() - b.at.getTime());
    this.arrivals = this.arrivals.filter((a) => a.at.getTime() > now);
    for (const a of due) await ingest(h, a.desk, a.party, a.who, a.text, a.at);
    return due.length;
  }
}
