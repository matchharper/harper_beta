// The effect tools. Each one is a place where something leaves the desk, so each is where
// a boundary is enforced: who a desk may write to, opt-outs, recorded agreement.
// Everything else Harper does is reading and writing its own files.
import { createSdkMcpServer, type SdkMcpToolDefinition, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { type Clock, fmt, parseWhen } from "./clock.js";
import { config, TIME_ZONE } from "./config.js";
import { type DeskView, writeThrough } from "./files.js";
import { type Channels, deliver, threading } from "./outbox.js";
import { deskKind, type ExtraRecord } from "./render.js";
import { type DeskId, type Message, newToken, type Party, type PersonRec, slug, type Store } from "./store.js";

// The outside world as the harness sees it: channels, people data, researchers.
export interface World extends Channels {
  lookupContact(name: string, profile: string, store: Store, at: Date): Promise<string[]>;
  research(brief: string, desk: DeskId): Promise<{ text: string; costUsd: number }>;
  // A Harper-wide "stop writing to me" for any of these addresses, from outside this harness.
  optedOut(emails: string[]): Promise<{ at: string; reason: string } | null>;
  // What Harper knows about this person from its other services, for their desk.
  personRecords(person: PersonRec): Promise<ExtraRecord[]>;
  // One line for a search opening a conversation: whether other Harper services know them.
  priorContact(person: PersonRec): Promise<string | null>;
  careerAccount(emails: string[]): Promise<string | null>;
}

// `spent` collects what the wake paid for besides its own model calls (researchers).
export type ToolContext = { store: Store; view: DeskView; desk: DeskId; wakeId: string; clock: Clock; world: World; spent: { researchUsd: number } };

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const refused = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

export function harperTools(ctx: ToolContext) {
  return createSdkMcpServer({ name: "harper", alwaysLoad: true, tools: toolList(ctx) });
}

// The address a person is written to: the one they last wrote from, else the first on file.
function personAddress(person: PersonRec, history: Message[]) {
  const wrote = [...history].reverse().find((m) => m.dir === "in" && m.fromEmail && person.emails.some((e) => e.toLowerCase() === m.fromEmail!.toLowerCase()));
  return wrote?.fromEmail ?? person.emails[0];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toolList(ctx: ToolContext): SdkMcpToolDefinition<any>[] {
  const { store, view, desk, clock, world, wakeId } = ctx;
  const kind = deskKind(desk);
  const id = desk.split("/")[1];

  type Outbound = { party: Party; who: string; channel: string; text: string; subject?: string; to: string[]; introFor?: string; meta?: Record<string, unknown> };
  const post = async (out: Outbound) => {
    const at = clock.now();
    const internal = out.party === "team";
    const held = !internal && world.holdsOutbound;
    const msg = (await store.addMessage({
      ts: at.toISOString(), desk, dir: "out", party: out.party, who: out.who, channel: out.channel, subject: out.subject, text: out.text,
      wakeId, delivery: held ? "held" : "queued", introFor: out.introFor, to: out.to, meta: out.meta,
    }))!;
    if (held) await world.held?.(msg).catch(() => {});
    if (held) return text(`Held: messages are in review mode, so this is waiting for the Harper team to release it. It has not reached ${out.who}.`);
    const result = await deliver(store, world, msg.id, at);
    if (result.delivery !== "sent") return refused(`Not delivered to ${out.who}: ${result.detail ?? "the channel refused it"}.`);
    return text(internal ? `Sent to the Harper team at ${fmt(at)}. Their answer arrives in a later wake.` : `Sent to ${out.who} at ${fmt(at)}.`);
  };

  // An email continues its thread unless a new subject starts another.
  const emailThread = async (party: Party, subject?: string) => {
    const t = threading(await store.messages(desk), desk, party, subject);
    return t ? { subject: t.subject, meta: { inReplyTo: t.inReplyTo, references: t.references } } : null;
  };

  const sendArgs = {
    text: z.string().describe("The message as they will read it."),
    subject: z.string().optional().describe("For email: the subject of a new thread. Leave it out to continue the thread you already have."),
    ...(kind === "search" ? { channel: z.enum(["email", "slack"]).optional().describe('Where to write when Slack is connected: "slack" posts in the shared channel. Email when left out.') } : {}),
  };
  const send = tool(
    "send",
    kind === "search"
      ? "Send a message to the company you are running this search for. Email goes to the company's contacts on this search; Slack goes to the channel shared with them, when there is one. One call is one message."
      : "Send a message to the person this desk is for. One call is one message, to them only.",
    sendArgs,
    async (args: { text: string; subject?: string; channel?: "email" | "slack" }) => {
      if (kind === "person") {
        const person = (await store.person(id))!;
        if (person.suppressed) return refused(`Not sent: ${person.name} asked not to be contacted on ${fmt(person.suppressed.at)}.`);
        if (!person.emails.length) return refused(`Not sent: there is no address on file for ${person.name}.`);
        const stop = await world.optedOut(person.emails);
        if (stop) {
          await store.updatePerson(id, { suppressed: stop });
          return refused(`Not sent: ${person.name} asked Harper not to write to them (${stop.reason}, ${fmt(stop.at)}). This now holds for every search.`);
        }
        const thread = await emailThread("person", args.subject);
        if (!thread) return refused("Not sent: the first email to someone needs a subject.");
        return post({ party: "person", who: person.name, channel: "email", text: args.text, subject: thread.subject, to: [personAddress(person, await store.messages(desk))], meta: thread.meta });
      }
      const search = (await store.search(id))!;
      const who = search.contacts.map((c) => c.name).join(", ");
      if (search.suppressed) return refused(`Not sent: ${search.company} asked Harper to stop writing on ${fmt(search.suppressed.at)}.`);
      if (args.channel === "slack") {
        const channels = await store.slackChannelsOf(id);
        if (!channels.length) return refused("Not sent: no Slack channel is connected to this search. Email reaches them.");
        const c = channels.at(-1)!;
        return post({ party: "client", who: `${search.company} on Slack`, channel: "slack", text: args.text, to: [c.channel_id], meta: { slackTeam: c.team_id } });
      }
      if (!search.contacts.length) return refused(`Not sent: there is no email address on file for ${search.company}.`);
      const thread = await emailThread("client", args.subject);
      if (!thread) return refused("Not sent: the first email to someone needs a subject.");
      return post({ party: "client", who, channel: "email", text: args.text, subject: thread.subject, to: search.contacts.map((c) => c.email), meta: { ...thread.meta, unsolicited: search.origin === "team" } });
    },
  );

  const askTeam = tool(
    "ask_team",
    "Write to the Harper team (people). Use it for what only a person can do or decide: a call, commercial terms, an exception, another way to reach someone. Their answer arrives in a later wake.",
    { text: z.string().describe("What you need and the context they need to act on it.") },
    async (args) => post({ party: "team", who: "Harper team", channel: "team", text: args.text, to: [] }),
  );

  const research = tool(
    "research",
    "Send a researcher to find things out: about a company, a market, or people who fit a description. The researcher cannot see your files or this conversation, so the brief must contain everything it needs: what to find, what you already know, and what a useful answer looks like. It returns a written report with sources, which is also saved in your folder. Calls made together run at the same time.",
    { brief: z.string() },
    async (args) => {
      const { text: report, costUsd } = await world.research(args.brief, desk);
      ctx.spent.researchUsd += costUsd;
      const rel = `${desk}/research/${await store.nextId("r")}.md`;
      await writeThrough(store, view, rel, `<!-- Researcher's report. Brief:\n${args.brief}\n-->\n\n${report}\n`, clock.now().toISOString(), wakeId);
      return text(`${report}\n\n(Saved as ${rel}.)`);
    },
  );

  const wake = tool(
    "wake",
    "Set a wake for this desk at a later time. When it comes due you are woken with your note. This is the only way anything happens later.",
    {
      when: z.string().describe(`"+3d", "+4h", "+30m", or a time in ${TIME_ZONE} such as "2026-12-17 09:00".`),
      note: z.string().describe("What your later self should know and do. It will remember nothing else."),
    },
    async (args) => {
      const at = parseWhen(args.when, clock.now());
      if (!at) return refused(`"${args.when}" is not a time this tool understands. Use "+3d", "+4h", "+30m" or "2026-12-17 09:00".`);
      const evId = await store.enqueue({ desk, at: at.toISOString(), kind: "timer", from: "yourself", text: args.note }, clock.now().toISOString());
      return text(`Wake ${evId} set for ${fmt(at)}, ${TIME_ZONE}.`);
    },
  );

  const cancelWake = tool(
    "cancel_wake",
    "Cancel a wake you set that is no longer needed.",
    { id: z.string().describe("The wake's id, as listed under the wakes you have set.") },
    async (args) => ((await store.cancel(desk, args.id)) ? text(`Wake ${args.id} cancelled.`) : refused(`No pending wake ${args.id} on this desk.`)),
  );

  const tell = tool(
    "tell",
    kind === "search"
      ? "Leave a note for the Harper of a person you have opened a conversation with. Use it when something changed that they should know: the company wants to meet, an answer to the person's question, an updated ask. They can read your ask.md and PITCH.md; write there what should last, and here what is new."
      : "Leave a note for a search that asked you to talk with this person. Use it when your report changed in a way the search should know, or when you need something from the company.",
    {
      desk: z.string().describe(kind === "search" ? "people/<person>" : "searches/<search>"),
      note: z.string(),
      wake: z
        .boolean()
        .describe("true wakes their Harper now, a full wake of its own, to act on the note. false leaves the note for the next time they wake for another reason."),
    },
    async (args) => {
      const [targetKind, targetId] = args.desk.split("/");
      const linked =
        kind === "search" ? targetKind === "people" && (await store.link(id, targetId)) : targetKind === "searches" && (await store.link(targetId, id));
      if (!linked) return refused(`${args.desk} is not a desk this one is connected to.`);
      const now = clock.now().toISOString();
      const from = kind === "search" ? `the search desk ${desk}` : `the Harper of ${(await store.person(id))!.name} (${desk})`;
      await store.enqueue({ desk: args.desk, at: now, kind: "note", from, text: args.note, quiet: !args.wake }, now);
      if (!args.wake) {
        const next = (await store.pendingFor(args.desk as DeskId)).find((e) => !e.quiet);
        return text(
          next
            ? `Note left for ${args.desk}. Its Harper next wakes ${fmt(next.at)} and will see it then.`
            : `Note left for ${args.desk}. Its Harper has no wake set, so it will see the note when something else wakes it.`,
        );
      }
      return text(`Note left for ${args.desk}. Its Harper will be woken.`);
    },
  );

  if (kind === "person") {
    const recordConsent = tool(
      "record_consent",
      "Record what this person agreed the company may be told. The system keeps it and the search sees it. Call it when they have actually agreed, each time what they agreed to changes; the latest record replaces the earlier one. An introduction can be sent only when the record says the company may learn who they are.",
      {
        search: z.string().describe("The search id the agreement is for."),
        agreed: z.string().describe("What they agreed may be shared, as closely to their words as you can, and anything they excluded."),
        name_may_be_shared: z.boolean().describe("Whether they agreed that the company may learn who they are. False when they agreed only to something being passed on without their name."),
      },
      async (args) => {
        const searchId = args.search.replace(/^searches\//, "");
        if (!(await store.link(searchId, id))) return refused(`searches/${searchId} has not asked about this person.`);
        await store.setConsent(searchId, id, { at: clock.now().toISOString(), agreed: args.agreed, named: args.name_may_be_shared });
        const name = (await store.person(id))!.name;
        return text(`Recorded on ${fmt(clock.now())}: ${name} ${args.name_may_be_shared ? "agreed that the company may learn who they are" : "agreed to this being passed on without their name"}. The search can see the record.`);
      },
    );
    const stopContact = tool(
      "stop_contact",
      "Record that this person asked not to be contacted again. From then on the system refuses every message to them, from any search.",
      { reason: z.string().describe("What they said.") },
      async (args) => {
        await store.updatePerson(id, { suppressed: { at: clock.now().toISOString(), reason: args.reason } });
        return text(`Recorded. Messages to ${(await store.person(id))!.name} are now refused.`);
      },
    );
    return [send, askTeam, research, tell, recordConsent, stopContact, wake, cancelWake];
  }

  const openConversation = tool(
    "open_conversation",
    "Ask for a person to be approached. The system finds how to reach them, gives them a Harper of their own, and hands that Harper your ask together with PITCH.md. That Harper writes to them and reports back in people/<person>/report.md in your folder. Calling it again for the same person replaces the ask.",
    {
      name: z.string(),
      profile: z.string().describe("Where their public profile is: the link or reference the research gave."),
      ask: z.string().describe("For their Harper: why this person, what you would like to learn, anything about how to approach them. It may reach the person, so only what the company agreed can be shared."),
      known: z.string().optional().describe("Public facts about them worth starting their record with, with sources."),
    },
    async (args) => {
      const now = clock.now();
      const at = now.toISOString();
      let person = await store.findPerson(args.profile, args.name);
      if (!person) {
        const emails = await world.lookupContact(args.name, args.profile, store, now);
        if (!emails.length) return refused(`Not opened: no address was found for ${args.name}. The Harper team may know another way to reach them.`);
        // The same address means the same person, however the profile was written this time.
        person = await store.findPersonByEmail(emails);
        if (person) await store.updatePerson(person.id, { refs: [...person.refs, args.profile] });
        else {
          // Folder name: the handle in the profile link, else the name, else a number.
          const handle = slug(args.profile.replace(/[/?#]+$/, "").split("/").pop() ?? "");
          let pid = handle || slug(args.name) || (await store.nextId("p"));
          while (await store.hasPersonId(pid)) pid = `${pid}-${await store.nextId("")}`;
          const rec: PersonRec = {
            id: pid, name: args.name, emails, refs: [args.profile], replyToken: newToken(), createdAt: at,
            talentId: (await world.careerAccount(emails)) ?? undefined,
            suppressed: (await world.optedOut(emails)) ?? undefined,
          };
          const added = await store.addPersonWithinDailyLimit(rec, config.limits.newPeoplePerDay);
          if (!added.ok) {
            return refused(`Not opened: ${added.opened} people were newly approached today across all of Harper, which is the daily limit that protects mail deliverability. It resets at midnight ${TIME_ZONE}.`);
          }
          await writeThrough(
            store, view, `people/${pid}/PERSON.md`,
            `# ${args.name}\n\nPublic profile: ${args.profile}\n\n## Public facts passed on by searches/${id} (${fmt(now)})\n\n${args.known ?? "(none given)"}\n`,
            at, wakeId,
          );
          person = (await store.person(pid))!;
        }
      }
      if (person.suppressed) return refused(`Not opened: ${person.name} asked not to be contacted on ${fmt(person.suppressed.at)}.`);
      const history = (await store.messages(`people/${person.id}`)).filter((m) => m.party === "person");
      const others = (await store.linksOfPerson(person.id)).filter((l) => l.search !== id).length;
      const existing = await store.link(id, person.id);
      if (!existing) await store.addLink({ search: id, person: person.id, openedAt: at });
      await writeThrough(store, view, `${desk}/people/${person.id}/ask.md`, `<!-- From searches/${id}, ${fmt(now)} -->\n\n${args.ask}\n`, at, wakeId);
      await store.enqueue(
        { desk: `people/${person.id}`, at, kind: "note", from: `the search desk ${desk}`, text: existing ? "The ask for this person was updated." : "A new ask: this search would like you to talk with this person." },
        at,
      );
      const elsewhere = await world.priorContact(person);
      const facts = [
        existing ? `Ask updated for ${person.name} (people/${person.id}).` : `Conversation opened with ${person.name} (people/${person.id}). Their Harper will read your ask and PITCH.md and decide how to approach them.`,
        history.length
          ? `Harper has been in touch with them before: last wrote ${fmt(history.filter((m) => m.dir === "out").at(-1)?.ts ?? history[0].ts)}; ${history.some((m) => m.dir === "in") ? "they have replied" : "they have not replied"}.`
          : "This harness has not been in touch with them before.",
        elsewhere ?? "",
        others ? "Another search is also in conversation with them; their Harper decides how to handle both." : "",
      ];
      return text(facts.filter(Boolean).join(" "));
    },
  );

  const introduce = tool(
    "introduce",
    "Introduce a person and the company to each other in one email that both receive. The system sends it only if the record says the person agreed the company may learn who they are.",
    {
      person: z.string().describe("people/<person>"),
      text: z.string().describe("The introduction, as both will read it."),
      subject: z.string().describe("The subject of the introduction email."),
    },
    async (args) => {
      const pid = args.person.replace(/^people\//, "");
      const link = await store.link(id, pid);
      const person = await store.person(pid);
      if (!link || !person) return refused(`${args.person} is not in a conversation with this search.`);
      if (person.suppressed) return refused(`Not sent: ${person.name} asked not to be contacted on ${fmt(person.suppressed.at)}.`);
      if (!link.consent?.named) return refused(`Not sent: there is no record that ${person.name} agreed the company may learn who they are. Their Harper records it when they do.`);
      const search = (await store.search(id))!;
      if (search.suppressed) return refused(`Not sent: ${search.company} asked Harper to stop writing on ${fmt(search.suppressed.at)}.`);
      if (!search.contacts.length) return refused(`Not sent: there is no email address on file for ${search.company}.`);
      const to =[...search.contacts.map((c) => c.email), personAddress(person, await store.messages(`people/${pid}`))];
      return post({ party: "client", who: `${search.contacts.map((c) => c.name).join(", ")} and ${person.name}`, channel: "email", text: args.text, subject: args.subject, to, introFor: `people/${pid}` });
    },
  );

  return [send, askTeam, research, openConversation, tell, introduce, wake, cancelWake];
}
