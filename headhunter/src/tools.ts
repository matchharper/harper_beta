// The effect tools. Each one is a place where something leaves the desk, so each is where
// a boundary is enforced (who a desk may write to, opt-outs, recorded agreement) and where the
// facts other wakes rely on are recorded (what the company was told about whom, what came of it).
// Everything else Harper does is reading and writing its own files.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { isPersonalMailAddress } from "../../src/lib/gtmPlays/personalMail.js";
import { badLinks, cancelCall, planCall, writeDoc } from "../../src/lib/headhunter/shared.js";
import { type Clock, fmt, parseWhen } from "./clock.js";
import { config, DESK_SRC, TIME_ZONE } from "./config.js";
import { type HarperTool, tool } from "./define.js";
import { type DeskView, writeThrough } from "./files.js";
import { tooLong } from "./guard.js";
import { type Channels, deliver, THEIR_HARPER, threading } from "./outbox.js";
import { deskKind, type ExtraRecord, writeScores, reached, wakeTime } from "./render.js";
import { criteriaIn, mark, type Placing, spread, standing } from "../../src/lib/headhunter/scores.js";
import { ANSWERS, type DeskId, DISCLOSURES, type LedgerKind, type Message, newToken, normalizeRef, OUTCOMES, type Party, personRef, type PersonRec, refsIn, slug, type Store, TAKEN_BACK } from "./store.js";

// The outside world as the harness sees it: channels and people data.
export interface World extends Channels {
  lookupContact(name: string, profile: string, store: Store, at: Date): Promise<string[]>;
  // Why an address they are said to have published can't be used, or null when it can.
  checkAddress?(email: string, page: string): Promise<string | null>;
  // A Harper-wide "stop writing to me" for any of these addresses, from outside this harness.
  optedOut(emails: string[]): Promise<{ at: string; reason: string } | null>;
  // What Harper knows about this person from its other services, for their desk.
  personRecords(person: PersonRec): Promise<ExtraRecord[]>;
  // One line for a search opening a conversation: whether other Harper services know them.
  priorContact(person: PersonRec): Promise<string | null>;
  careerAccount(emails: string[]): Promise<string | null>;
  // Whether this member's own Harper brings them other people's requests, so that they hear of an opening there.
  ownHarper?(talentId: string): Promise<boolean>;
  // A meeting room Harper and a guest can both enter with nobody there to admit them.
  openMeetRoom(): Promise<string>;
  // Where a session looks things up when it is not the open web (simulations).
  readonly sources?: string;
}

export type ToolContext = { store: Store; view: DeskView; desk: DeskId; wakeId: string; clock: Clock; world: World };

type ShownPerson = { name: string; profile: string; purpose: (typeof DISCLOSURES)[number]; told: string; forecast?: string };

// The same person is the same wherever they are named: their page, and their name where the
// page is shared with others.
const told = <T extends { name: string; profile: string }>(p: T): T => ({ ...p, profile: personRef(p.profile, p.name) });

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const refused = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

// The company, on a search it asked for in a member's conversation: Harper's side of thread.md names it this way there too.
const THEM = "them";
// Where the link of a room opened with an introduction stands in its text.
const MEET_MARK = "{meet}";
// Harper asks both sides how a talk went this long after it should have ended (호진, 2026-12-22: 30 minutes).
const MEETING_AFTER_MINUTES = 30;
// Someone whose own Harper was given this opening.
const throughOwnHarper = (history: Message[]) => history.some((m) => m.channel === THEIR_HARPER && m.meta?.kind === "ask" && m.delivery !== "discarded" && m.delivery !== "failed");

// The address a person is written to: the one they last wrote from, else the first on file.
function personAddress(person: PersonRec, history: Message[]) {
  const wrote = [...history].reverse().find((m) => m.dir === "in" && m.fromEmail && person.emails.some((e) => e.toLowerCase() === m.fromEmail!.toLowerCase()));
  return wrote?.fromEmail ?? person.emails[0];
}

export function toolList(ctx: ToolContext): HarperTool[] {
  const { store, view, desk, clock, world, wakeId } = ctx;
  const kind = deskKind(desk);
  const id = desk.split("/")[1];
  // A member asked for this search in their own conversation with Harper. The company reads and hears everything there.
  const request = view.request;

  type Outbound = { party: Party; who: string; channel: string; text: string; subject?: string; to: string[]; introFor?: string; meta?: Record<string, unknown>; forTeam?: string; on?: DeskId };
  // A line in the team's Slack thread for this search, about something that mattered. It never
  // holds up the thing it reports, and a channel that is down doesn't undo it.
  const report = async (line: string) => {
    const msg = (await store.addMessage({
      ts: clock.now().toISOString(), desk, dir: "out", party: "team", who: "Harper team", channel: "team", text: line, wakeId, delivery: "queued", to: [], meta: { kind: "report" },
    }))!;
    await deliver(store, world, msg.id, clock.now());
  };
  const needsTeamLine = (what: string) => refused(`Not sent: ${what}, so the team needs a line about it. Send it again with \`for_team\`.`);

  const post = async (out: Outbound, after?: (messageId: string) => Promise<void>) => {
    const at = clock.now();
    const internal = out.party === "team";
    const held = !internal && world.holdsOutbound;
    // Taken by the web app the moment it is queued, so what goes with it is written first.
    const taken = out.channel === THEIR_HARPER;
    const msg = (await store.addMessage({
      ts: at.toISOString(), desk: out.on ?? desk, dir: "out", party: out.party, who: out.who, channel: out.channel, subject: out.subject, text: out.text,
      wakeId, delivery: held ? "held" : taken ? "sending" : "queued", introFor: out.introFor, to: out.to, meta: { ...out.meta, ...(out.forTeam ? { forTeam: out.forTeam } : {}) },
    }))!;
    if (held) {
      await after?.(msg.id);
      const unseen = await world.held?.(msg).then(() => "", (error: Error) => ` Nobody on the team was told of it in Slack (${error.message}); it waits on the team screen only.`);
      return text(`Held: messages are in review mode, so this is waiting for the Harper team to release it. It has not reached ${out.who}.${unseen ?? ""}`);
    }
    if (taken) {
      await after?.(msg.id);
      await store.claimDelivery(msg.id, "sending", "queued");
      if (out.forTeam) await report(out.forTeam);
      return text(`With the Harper who talks with ${out.who === THEM ? "the company" : out.who}, who brings it to them.`);
    }
    const result = await deliver(store, world, msg.id, at);
    if (result.delivery !== "sent") return refused(`Not delivered to ${out.who}: ${result.detail ?? "the channel refused it"}.`);
    await after?.(msg.id);
    if (out.forTeam) await report(out.forTeam);
    return text(internal ? `Sent to the Harper team at ${fmt(at)}. Their answer arrives in a later wake.` : `Sent to ${out.who} at ${fmt(at)}.`);
  };

  // An email continues its thread unless a new subject starts another.
  const emailThread = async (party: Party, subject?: string) => {
    const t = threading(await store.messages(desk), desk, party, subject);
    return t ? { subject: t.subject, meta: { inReplyTo: t.inReplyTo, references: t.references } } : null;
  };

  const sendArgs = {
    text: z.string().describe(request ? "Everything you have for them to read now, in markdown, as they will read it." : "The message as they will read it."),
    ...(request ? {} : { subject: z.string().optional().describe("For email: the subject of a new thread. Your first email to them starts one, even when they wrote to Harper first. Leave it out to continue a thread you have already written in.") }),
    for_team: z
      .string()
      .optional()
      .describe(
        kind === "search"
          ? `One to three lines in Korean for the Harper team's Slack: who, why now, what you expect. Needed when this is the first ${request ? "text for" : "message to"} the company or it shows or recommends people.${request ? "" : " Leave it out for ordinary exchanges."}`
          : "One to three lines in Korean for the Harper team's Slack: who this is, why them, what you expect. Needed for the first message to someone. Leave it out for ordinary exchanges.",
      ),
    replaces_held: z.boolean().optional().describe("true when this takes the place of a message of yours that is still waiting for the team to release. The waiting one is dropped."),
    ...(kind === "search"
      ? {
          people: z
            .array(
              z.object({
                name: z.string(),
                profile: z.string().describe("Their public profile link, as research or the record gave it."),
                purpose: z
                  .enum(DISCLOSURES)
                  .describe('"calibration": a public profile shown as an example, to learn which direction is right. "recommendation": someone you are proposing they meet. "status": news about someone they already know of.'),
                told: z.string().describe("In a line: what this message lets the company know about this person, and where it says they stand. The Harper who talks with them relies on it to say truthfully what the company knows."),
                forecast: z.string().optional().describe("Never sent. For a recommendation, required: how likely the company says yes and what in its own words makes you think so; if it does, how likely a meeting really happens, on what grounds, and what could stop it. For an example: what you expect it to say, and why. Beside its real answer this shows how well you know this company's eye."),
              }),
            )
            .optional()
            .describe("Every person this message tells the company about, named or recognisable. Leave it out when there are none."),
        }
      : {}),
    ...(kind === "search" && !request ? { channel: z.enum(["email", "slack"]).optional().describe('Where to write when Slack is connected: "slack" posts in the shared channel. Email when left out.') } : {}),
  };
  const send = tool(
    "send",
    request
      ? "Give the company what you have for it to read. Your text becomes SEARCH.md, and the Harper who talks with them brings it to them in their own conversation; they read it as you wrote it. Each call replaces the whole of it, so it holds everything still worth their time with what is new first, and what they have answered is taken out. What they make of it comes back to you in their own words. Questions go by `ask_company` instead."
      : kind === "search"
      ? "Send a message to the company you are running this search for. Email goes to the company's contacts on this search; Slack goes to the channel shared with them, when there is one. One call is one message."
      : "Send a message to the person this desk is for. One call is one message, to them only.",
    sendArgs,
    async (args: { text: string; subject?: string; channel?: "email" | "slack"; for_team?: string; replaces_held?: boolean; people?: ShownPerson[] }) => {
      const bad = await badLinks(store.query, desk, args.text);
      if (bad.length) return refused(`Not sent: ${bad.join(", ")} is not a document of this desk, or not a call that can still start.`);
      const before = await store.messages(desk);
      // On a member's search the talk between them and Harper is on record here too; what this desk gave them is what counts.
      const first = !before.some((m) => m.dir === "out" && m.party === (kind === "person" ? "person" : "client") && !m.introFor && m.delivery !== "discarded" && (!request || m.meta?.kind === "found"));
      const shown = (args.people ?? []).map(told);
      const known = async (messageId: string) => {
        for (const p of shown) {
          const person = await store.findPerson(p.profile, p.name);
          await store.addLedger({ at: clock.now().toISOString(), search: id, person: person?.id, ref: p.profile, name: p.name, kind: p.purpose, text: p.told, forecast: p.forecast, messageId }, wakeId);
        }
        if (args.replaces_held) for (const m of before) if (m.desk === desk && m.delivery === "held" && m.party !== "team" && m.id !== messageId && (await store.claimDelivery(m.id, "held", "discarded"))) await store.setDelivery(m.id, { delivery: "discarded", detail: `${TAKEN_BACK} Harper wrote another in its place.` });
      };
      const forTeam = args.for_team?.trim() || undefined;
      if (kind === "person") {
        const person = (await store.person(id))!;
        if (person.suppressed) return refused(`Not sent: ${person.name} asked not to be contacted on ${fmt(person.suppressed.at)}.`);
        if (!person.emails.length) return refused(`Not sent: there is no address on file for ${person.name}.`);
        const stop = await world.optedOut(person.emails);
        if (stop) {
          await store.updatePerson(id, { suppressed: stop });
          return refused(`Not sent: ${person.name} asked Harper not to write to them (${stop.reason}, ${fmt(stop.at)}). This now holds for every search.`);
        }
        if (first && !args.for_team?.trim()) return needsTeamLine("this is the first message to them");
        const thread = await emailThread("person", args.subject);
        if (!thread) return refused("Not sent: the first email to someone needs a subject.");
        return post({ party: "person", who: person.name, channel: "email", text: args.text, subject: thread.subject, to: [personAddress(person, before)], meta: thread.meta, forTeam }, known);
      }
      const search = (await store.search(id))!;
      const who = search.contacts.map((c) => c.name).join(", ");
      if (search.suppressed) return refused(`Not sent: ${search.company} asked Harper to stop writing on ${fmt(search.suppressed.at)}.`);
      for (const p of shown) {
        const person = await store.findPerson(p.profile, p.name);
        if (p.purpose === "recommendation" && !p.forecast?.trim()) return refused(`Not sent: recommending ${p.name} needs a forecast of whether a meeting would really happen if the company says yes.`);
        if (!person) {
          // A page shared by several, and a name written another way: it may be someone whose word
          // is needed first.
          const near = (await store.peopleAt(p.profile)).filter((x) => !x.suppressed);
          for (const x of near) {
            const link = await store.link(id, x.id);
            if (link && !link.consent?.named && (await store.messages(`people/${x.id}`)).some((m) => m.dir === "in" && m.party === "person"))
              return refused(`Not sent: ${p.name} is given with a page that is on record for ${x.name}, who has answered Harper and has not agreed to be named. If they are the same person, that agreement comes first; if not, give a page that is only ${p.name}'s.`);
          }
          continue;
        }
        // Once someone has answered Harper, naming them to the company tells it something they
        // said in confidence, so it waits for their word. Before that there is nothing of theirs to tell.
        const history = await store.messages(`people/${person.id}`);
        const answered = history.some((m) => m.dir === "in" && m.party === "person");
        const consent = (await store.link(id, person.id))?.consent;
        // Their own Harper told them nobody learns of them before their yes.
        if (throughOwnHarper(history) && !consent?.named) return refused(`Not sent: ${p.name} was asked through their own Harper and has not said yes, so the company learns nothing of them yet, as an example either.`);
        if (answered && !consent?.named) return refused(`Not sent: ${p.name} has answered Harper and there is no record that they agreed the company may learn who they are. Tell the company what you can without pointing to them, or ask them first.`);
      }
      const shows = (args.people ?? []).some((p) => p.purpose !== "status");
      if ((first || shows) && !args.for_team?.trim()) return needsTeamLine(first ? "this is the first message to this company" : "it shows people to the company");
      if (request) return post({ party: "client", who: THEM, channel: THEIR_HARPER, text: args.text.trim(), to: [], meta: { kind: "found", search: id }, forTeam }, known);
      if (args.channel === "slack") {
        const channels = await store.slackChannelsOf(id);
        if (!channels.length) return refused("Not sent: no Slack channel is connected to this search. Email reaches them.");
        const c = channels.at(-1)!;
        return post({ party: "client", who: `${search.company} on Slack`, channel: "slack", text: args.text, to: [c.channel_id], meta: { slackTeam: c.team_id }, forTeam }, known);
      }
      if (!search.contacts.length) return refused(`Not sent: there is no email address on file for ${search.company}.`);
      const thread = await emailThread("client", args.subject);
      if (!thread) return refused("Not sent: the first email to someone needs a subject.");
      return post({ party: "client", who, channel: "email", text: args.text, subject: thread.subject, to: search.contacts.map((c) => c.email), meta: { ...thread.meta, unsolicited: search.origin === "team" }, forTeam }, known);
    },
  );

  const askCompany = tool(
    "ask_company",
    "Keep what you need to know from the company in front of the Harper who talks with them. Your text becomes QUESTIONS.md, which that Harper alone reads: it asks in its own words, when the talk gives room for it, and leaves out what they have already answered. Each question with why it matters to whom you look for, what you take the answer to be now, and by when it matters. Each call replaces the whole of it; send it empty once nothing is open. You go on working on what you take the answer to be. Their answers come back in their own words.",
    {
      text: z.string().describe("Every question still open, the one that would change your search most first."),
      soon: z.boolean().describe("true when the search is held up without it: that Harper then writes to them for it. false leaves it for the next time they talk."),
    },
    async (args) => {
      await store.addMessage({
        ts: clock.now().toISOString(), desk, dir: "out", party: "client", who: "the Harper who talks with them, for it alone", channel: THEIR_HARPER, text: args.text.trim() || "(no open questions)",
        wakeId, delivery: "queued", to: [], meta: { kind: "questions", search: id, soon: args.soon && Boolean(args.text.trim()) },
      });
      return text(args.text.trim() ? `With the Harper who talks with them. ${args.soon ? "It asks them now." : "It asks when they next talk."}` : "Cleared: nothing is open.");
    },
  );

  const askTeam = tool(
    "ask_team",
    "Ask the Harper team (people, in Slack) to decide or do something only a person can: a call, commercial terms, an exception, another way to reach someone, a change to how Harper works. Written in Korean. They have not followed the search, so this is all they know. Their answer arrives in a later wake.",
    {
      decide: z.string().describe("What you need them to decide or do, in one sentence. It is the headline."),
      read: z.string().describe("What they must know to answer: the situation in a few lines, quoting the sentences that matter, with links."),
      give_back: z.string().describe("What you need back and in what form: a yes or no, a line to pass on, an evaluation, notes from a call and the questions it should answer."),
      suggestion: z.string().describe("The options, the one you would choose, and why."),
      by: z.string().describe("By when, and what you will do if nobody has answered by then."),
    },
    async (args) =>
      post({
        party: "team", who: "Harper team", channel: "team", to: [],
        text: [`*${args.decide.trim()}*`, `*읽을 것*\n${args.read.trim()}`, `*답으로 주실 것*\n${args.give_back.trim()}`, `*제 생각*\n${args.suggestion.trim()}`, `*기한*\n${args.by.trim()}`].join("\n\n"),
      }),
  );

  const wake = tool(
    "wake",
    "Set a wake for this desk at a later time. When it comes due you are woken with your note. This is the only way anything happens later.",
    {
      when: z.string().describe(`"+3d", "+4h", "+30m", or a time in ${TIME_ZONE} such as "2026-12-17 09:00".`),
      note: z.string().describe("Why you set it: what to do or look at first then. That wake reads your files and the records like any other, so what should last belongs in them, not here."),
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

  const writeDocument = tool(
    "write_document",
    "Write a document they can open from a link and edit themselves, or write a new version of one. Use it when it is easier for them to correct or fill in something than to answer in a message: your description of who they need, the conditions as you understood them, questions to answer at their own pace, a text about them that has to be right. They see a plain page with your text and change it in place, and you are woken five minutes after they stop saving, with what changed. Only the people this desk writes to can open it unless they widen that themselves. It reaches nobody until you put its link in a message.",
    {
      title: z.string().describe("What it is, in their language."),
      text: z.string().describe("The whole document in markdown (headings, bold, italics, lists, links), written for them to read and change. It is theirs to see, so nothing the other side told you in confidence."),
      document: z.string().optional().describe("To write a new version: the document's id, such as d12. Leave it out to start one."),
      version: z.number().int().optional().describe("With `document`: the version you read. If someone saved after it, nothing is written."),
    },
    async (args) => {
      const { doc, conflict } = await store.inTx((query) => writeDoc(query, desk, { id: args.document, version: args.version, title: args.title.trim(), body: args.text.trim() }, clock.now()));
      if (conflict) return refused(`Not written: ${conflict.id} is at version ${conflict.version}, last saved by ${conflict.updated_by} on ${fmt(conflict.updated_at)}, and you gave ${args.version ?? "no version"}. It now reads:\n\n${conflict.body}`);
      if (!doc) return refused(`There is no document ${args.document} on this desk.`);
      return text(`${doc.id} is at version ${doc.version}. Write {doc:${doc.id}} in a message where the link should stand.`);
    },
  );

  const setUpCall = tool(
    "set_up_call",
    "Set up a voice call that Harper holds itself, in Google Meet. It opens the room and stores what the Harper in the room will have; then you send the link in a message. They press it whenever it suits them, or at a time you agreed, and Harper joins and talks with them. You are woken with everything that was said when it ends, when it breaks off, and when nobody came by the time you agreed. The Harper in the room can look nothing up and knows only what you write here. Use it when talking gets further than writing would. With `call` it rewrites the preparation of one that has not started.",
    {
      with: z.string().describe("Their name. It labels what they say in the record of the call; how to address them belongs in the brief."),
      language: z.string().describe("The language to talk in."),
      goal: z.string().describe("What should be true or known when the call ends, and why it matters now."),
      brief: z.string().describe("Everything the Harper in the room needs: who they are and what was said so far, the company and the role, what they are likely to ask with the answers, and by name what must not be said or promised."),
      questions: z.string().describe("What to find out, most important first, with what a good answer contains and what to follow up on."),
      ending: z.string().describe("When the call has done its work, how to close it, what to tell them happens next, and what to do if they are short of time or don't want to go on."),
      minutes: z.number().int().min(5).max(60).optional().describe("How long it should take; 15 when left out. They are told this."),
      at: z.string().optional().describe(`A time you agreed with them, in ${TIME_ZONE}, such as "2026-12-17 15:00". Leave it out when they can come whenever they like.`),
      call: z.string().optional().describe("To change one you set up: its id, such as c12."),
    },
    async (args) => {
      const at = args.at ? parseWhen(args.at, clock.now()) : null;
      if (args.at && (!at || at <= clock.now())) return refused(`"${args.at}" is not a time to come that this tool understands. Use "2026-12-17 15:00".`);
      const plan = {
        with_whom: args.with.trim(), language: args.language.trim(), goal: args.goal.trim(), brief: args.brief.trim(), questions: args.questions.trim(), ending: args.ending.trim(),
        minutes: args.minutes ?? 15, planned_at: at, guide: fs.readFileSync(path.join(DESK_SRC, "CALL.md"), "utf8").trim(),
      };
      let where: { id: string } | { meetUrl: string };
      if (args.call) where = { id: args.call };
      else {
        try {
          where = { meetUrl: await world.openMeetRoom() };
        } catch (error) {
          return refused(`No call was set up: ${(error as Error).message}. Harper cannot hold calls until the team has fixed this, so don't offer one.`);
        }
      }
      const call = await store.inTx((query) => planCall(query, desk, plan, where, clock.now()));
      if (!call) return refused(`${args.call} is not a call of this desk that has yet to start.`);
      return text(`${call.id} is ready${at ? ` for ${fmt(at)}` : ""}. Write {call:${call.id}} in a message where the link should stand. Nobody has it until then.`);
    },
  );

  const dropCall = tool(
    "cancel_call",
    "Withdraw a call that has not started. Its link then says that it was cancelled.",
    { call: z.string().describe("The call's id, such as c12.") },
    async (args) => ((await store.inTx((query) => cancelCall(query, desk, args.call))) ? text(`${args.call} is cancelled.`) : refused(`${args.call} is not a call of this desk that has yet to start.`)),
  );

  const tell = tool(
    "tell",
    kind === "search"
      ? "Leave a note for the Harper of a person you have opened a conversation with. Use it when something changed that they should know: the company wants to meet, an answer to the person's question, an updated ask. Of your files they read the pitch and their ask; write there what should last, and here what is new."
      : "Leave a note for a search that asked you to talk with this person. The search can read their record and conversation. Use it when the search should act: they agreed to something, set a condition, asked what only the company can answer, or it is over, with your read of where this goes. Another open search can be told too, when what they want is what it offers: it sees only your note and their MATCHING.md, so leave out what they said in confidence and which company you were talking about.",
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
        kind === "search" ? targetKind === "people" && (await store.link(id, targetId)) : targetKind === "searches" && ((await store.link(targetId, id)) || (await store.searches()).some((s) => s.id === targetId && !s.closedAt && !s.suppressed));
      if (!linked) return refused(`${args.desk} is not a desk this one is connected to.`);
      // Their own Harper speaks with them: it is told in words they can read, and only once they have said something.
      if (request && throughOwnHarper(await store.messages(args.desk)))
        return post({ on: args.desk as DeskId, party: "person", who: (await store.person(targetId))!.name, channel: THEIR_HARPER, text: args.note, to: [], meta: { kind: "note", search: id } });
      const now = clock.now().toISOString();
      const from = kind === "search" ? `the search desk ${desk}` : `the Harper of ${(await store.person(id))!.name} (${desk})`;
      await store.enqueue({ desk: args.desk, at: now, kind: "note", from, text: args.note, quiet: !args.wake }, now);
      if (!args.wake) {
        const next = (await store.pendingFor(args.desk as DeskId)).find((e) => !e.quiet);
        return text(
          next
            ? `Note left for ${args.desk}. Its Harper ${wakeTime(next.at, clock.now())} and will see it then.`
            : `Note left for ${args.desk}. Its Harper has no wake set, so it will see the note when something else wakes it.`,
        );
      }
      return text(`Note left for ${args.desk}. Its Harper will be woken.`);
    },
  );

  // A message waits while the team reads it, and what it says can stop being true meanwhile.
  const takeBack = tool(
    "take_back",
    kind === "search"
      ? "Take back messages that still wait for the Harper team to release, so that they never go out: yours to the company, or those to a person you opened a conversation with, when something changed since they were written (the company asked to wait, the facts in them are no longer true). Their Harper is told why and can write again when the time is right. What has already left can't be taken back."
      : "Take back your messages to this person that still wait for the Harper team to release, so that they never go out. What has already left can't be taken back. To put a better one in its place, use `send` with `replaces_held` instead.",
    {
      ...(kind === "search" ? { person: z.string().optional().describe("people/<person>, when it is a message to them. Leave it out for your own to the company.") } : {}),
      why: z.string(),
    },
    async (args: { person?: string; why: string }) => {
      const target = (args.person ? `people/${args.person.replace(/^people\//, "")}` : desk) as DeskId;
      if (target !== desk && !(await store.link(id, target.split("/")[1]))) return refused(`${target} is not someone this search opened a conversation with.`);
      let taken = 0;
      for (const m of await store.messages(target)) {
        if (m.desk !== target || m.delivery !== "held" || m.party === "team" || !(await store.claimDelivery(m.id, "held", "discarded"))) continue;
        await store.setDelivery(m.id, { delivery: "discarded", detail: `${TAKEN_BACK} ${args.why}` });
        taken++;
      }
      if (!taken) return refused(`Nothing to ${target === desk ? "them" : target} is waiting to be released.`);
      if (target !== desk) {
        const now = clock.now().toISOString();
        await store.enqueue({ desk: target, at: now, kind: "note", from: `the search desk ${desk}`, text: `Your message that was waiting for the team was taken back and has not reached them. Why: ${args.why}`, quiet: true }, now);
      }
      return text(`Taken back: ${taken}. ${target === desk ? "They have" : "That person has"} not seen it.`);
    },
  );

  if (kind === "review") {
    const tellTeam = tool(
      "report",
      "Post in the Harper team's Slack what this review found and changed. In Korean.",
      { text: z.string() },
      async (args) => {
        await report(args.text);
        return text("Posted for the Harper team.");
      },
    );
    return [tellTeam, askTeam, wake, cancelWake];
  }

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
    const recordAnswer = tool(
      "record_answer",
      "Record where this person came down on meeting the company, or that Harper will not connect them although they wanted it. Call it each time this changes. Harper counts from it how often someone who said yes got to meet, and why not. It stays inside Harper: the search that asked reads it beside where it had placed them, and it changes nothing about what the company may be told; that is `record_consent`.",
      {
        search: z.string().describe("The search id."),
        what: z
          .enum(ANSWERS)
          .describe('"wants_in": they want to meet the company, outright or if a condition is met. "turned_down": they don\'t and you are done asking, also when they had said yes before. "not_brought": they wanted to and it ends on Harper\'s side, because it turned out not to be right or the search is over.'),
        why: z.string().describe("The reason as they gave it, or yours, and what would have changed it."),
      },
      async (args) => {
        const searchId = args.search.replace(/^searches\//, "");
        if (!(await store.link(searchId, id))) return refused(`searches/${searchId} has not asked about this person.`);
        const person = (await store.person(id))!;
        const company = (await store.ledgerOfPerson(person)).filter((l) => l.search === searchId && ["wants_to_meet", "passed"].includes(l.kind)).at(-1);
        await store.addLedger({ at: clock.now().toISOString(), search: searchId, person: id, ref: person.refs[0] ?? id, name: person.name, kind: args.what, text: args.why }, wakeId);
        return text(`Recorded.${company ? ` On ${fmt(company.at)} the company ${company.kind === "passed" ? "passed on them" : "said it wants to meet them"}.` : " The company has given no answer about them yet."}`);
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
    return [send, takeBack, writeDocument, setUpCall, dropCall, askTeam, tell, recordConsent, recordAnswer, stopContact, wake, cancelWake];
  }

  // An error means nobody could look, which says nothing about the person.
  const findAddresses = async (name: string, profile: string) =>
    world.lookupContact(name, profile, store, clock.now()).then((emails) => ({ emails, down: null as string | null }), (error: Error) => ({ emails: [] as string[], down: error.message }));
  // An address the service gave that is not used is not the same as none: one of theirs may be out there.
  const notUsed = async (profile: string) => {
    const why = (await store.lookups(profile.trim()))[0]?.detail?.refused;
    return typeof why === "string" ? `the address service gave one, but ${why}` : null;
  };

  // The account of a member whose own Harper brings them openings like this one. Such a person is not written to by mail.
  const theirOwnHarper = async (person: PersonRec | undefined, emails: string[]) => {
    const talent = person?.talentId ?? (emails.length ? await world.careerAccount(emails) : null);
    return talent && (await world.ownHarper?.(talent)) ? talent : null;
  };

  const canReach = tool(
    "can_reach",
    "Find out whether Harper has a way to write to people you have decided are worth approaching, before you write an ask or tell the company about them. For about half of people no address turns up. Looking one up can cost money, so ask about those you would really write to, not about a list. It writes to nobody, and it is no measure of how right someone is.",
    { people: z.array(z.object({ name: z.string(), profile: z.string().describe("The public page you would give `open_conversation`.") })).min(1).max(10) },
    async (args) => {
      const lines: string[] = [];
      for (const given of args.people) {
        const p = told(given);
        const person = await store.findPerson(p.profile, p.name);
        const { emails, down } = person ? { emails: person.emails, down: null } : await findAddresses(p.name, given.profile);
        const stop = person?.suppressed ?? (emails.length ? await world.optedOut(emails) : null);
        const none = stop || emails.length || down ? null : await notUsed(given.profile);
        const own = request && !stop ? await theirOwnHarper(person, emails) : null;
        lines.push(`- ${p.name}: ${stop ? "asked not to be contacted" : own ? "a member of Harper, whose own Harper tells them (`open_conversation` with `for_them`)" : emails.length ? `can be written to${person ? " (Harper already has a desk for them)" : ""}` : down ? `not known, because ${down}` : none ? `no address of theirs found: ${none}` : "no address found"}`);
      }
      return text(lines.join("\n"));
    },
  );

  const openConversation = tool(
    "open_conversation",
    "Ask for a person to be approached. The system finds how to reach them, gives them a Harper of their own, and hands that Harper your ask. Of this search it reads the pitch, the shared documents and the ask, and nothing else. That Harper writes to them and reports back through its notes; you can read their conversation and record in people/<person>/. Calling it again for the same person replaces the ask.",
    {
      name: z.string(),
      profile: z.string().describe("Where their public profile is: the link or reference the research gave."),
      ask: z.string().describe("For their Harper: why this person, what you would like to learn, anything about how to approach them. Colleagues compare mails, and their Harper sees no one else's: when you have written to anyone on their team, say so and what that mail said."),
      address: z.object({ email: z.string(), page: z.string().describe("The public page or paper that shows it. For a commit, its .patch page: the commit page itself does not show the address.") }).optional().describe("An address they published themselves, when you came across one: on their own site, their lab's page, a paper, or their commits. It is used when Harper has no personal one; the page is checked. A personal or university one, not an employer's."),
      known: z.string().optional().describe("Public facts about them worth starting their record with, with sources."),
      ...(request ? { for_them: z.string().optional().describe("Needed for a member whose own Harper tells them (`can_reach` says so), and used for nobody else: why you thought of them for this, in a few lines written to them. They read it as you wrote it, beside SHARE.md, and their Harper has PITCH.md for what they ask. Nothing you know of them that they did not make public."), for_team: z.string().optional().describe("Needed with `for_them`: one to three lines in Korean for the Harper team's Slack on who this is, why them, what you expect.") } : {}),
    },
    async (given: { name: string; profile: string; ask: string; address?: { email: string; page: string }; known?: string; for_them?: string; for_team?: string }) => {
      const args = told(given);
      const now = clock.now();
      const at = now.toISOString();
      if (request && !(await store.readFile(`${desk}/SHARE.md`))?.trim())
        return refused(`Not opened: there is no SHARE.md yet, and people are told of the opening from it. The Harper who talks with the company writes it, and you are woken when it is there. Go on finding and judging people; your \`ask\` was not kept.`);
      let person = await store.findPerson(args.profile, args.name);
      if (!person) {
        let { emails, down } = await findAddresses(args.name, given.profile);
        // A school address on file may be from a school they have left; one they publish is current.
        if (args.address && !emails.some(isPersonalMailAddress)) {
          const bad = world.checkAddress ? await world.checkAddress(args.address.email, args.address.page) : "this setting has no web to check it on";
          if (bad && !emails.length) return refused(`Not opened: no other address was found for ${args.name}, and the one you gave can't be used: ${bad}.`);
          if (!bad) emails = [args.address.email.trim().toLowerCase()];
          if (!bad) await store.recordLookup({ ref: args.profile, name: args.name, source: "published", found: true, costUsd: 0, detail: { email: emails[0], page: args.address.page }, at });
        }
        if (!emails.length && down) return refused(`Not opened: ${down}. That says nothing about whether ${args.name} can be reached. Your \`ask\` was not kept: put it in this search's records, and set a wake to try again.`);
        if (!emails.length) return refused(`Not opened: no address was found for ${args.name}${await notUsed(given.profile).then((why) => (why ? ` (${why})` : ""))}. Your \`ask\` was not kept: put it in this search's records if you mean to come back to them. If they give an address on their own site, their lab's page, a paper or their commits, pass it as \`address\`. The Harper team may know another way to reach them.`);
        // The same address means the same person, however the profile was written this time.
        person = await store.findPersonByEmail(emails);
        if (person) await store.updatePerson(person.id, { refs: [...person.refs, args.profile] });
        else {
          // Folder name: the handle in the profile link, else the name, else a number.
          const handle = slug(given.profile.split("#")[0].replace(/[/?#]+$/, "").split("/").pop() ?? "");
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
      const talent = request ? await theirOwnHarper(person, person.emails) : null;
      if (talent) {
        if (!given.for_them?.trim() || !given.for_team?.trim()) return refused(`Not opened: ${person.name} is a member of Harper, and their own Harper tells them. Call it again with \`for_them\` and \`for_team\`.`);
        const link = await store.link(id, person.id);
        if (link && throughOwnHarper(await store.messages(`people/${person.id}`))) return refused(`Their own Harper has this opening for ${person.name} since ${fmt(link.openedAt)}. What is new goes to them with \`tell\`, once they have answered.`);
        if (!person.talentId) await store.updatePerson(person.id, { talentId: talent });
        await store.attachLedger(person);
        if (!link) await store.addLink({ search: id, person: person.id, openedAt: at });
        await writeThrough(store, view, `${desk}/people/${person.id}/ask.md`, `<!-- From searches/${id}, ${fmt(now)} -->\n\n${args.ask}\n`, at, wakeId);
        const more = await store.readFile(`${desk}/PITCH.md`);
        const said = await post({ on: `people/${person.id}`, party: "person", who: person.name, channel: THEIR_HARPER, text: given.for_them.trim(), to: [], meta: { kind: "ask", search: id, more }, forTeam: given.for_team.trim() });
        return text(`${person.name} (people/${person.id}) is a member of Harper. ${said.content[0].text} Their answer comes to you as a note, and the company learns of them only from you, after their yes.`);
      }
      // Their Harper reads the ask whole at every wake and can't shorten it.
      const long = tooLong(`searches/${id}/people/${person.id}/ask.md`, args.ask.length + 60);
      if (long) return refused(`Not opened. ${long}`);
      const history = (await store.messages(`people/${person.id}`)).filter((m) => m.party === "person" && (m.dir === "in" || reached(m)));
      const wrote = history.filter((m) => m.dir === "out").at(-1);
      const others = (await store.linksOfPerson(person.id)).filter((l) => l.search !== id).length;
      const existing = await store.link(id, person.id);
      await store.attachLedger(person);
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
          ? `Harper has been in touch with them before: ${wrote ? `last wrote ${fmt(wrote.ts)}` : "they wrote first"}; ${history.some((m) => m.dir === "in") ? "they have replied" : "they have not replied"}.`
          : "Nothing Harper wrote has reached them before.",
        elsewhere ?? "",
        others ? "Another search is also in conversation with them; their Harper decides how to handle both." : "",
      ];
      return text(facts.filter(Boolean).join(" "));
    },
  );

  const introduce = tool(
    "introduce",
    "Introduce a person and the company to each other in one email that both receive. The system sends it only if the record says the person agreed the company may learn who they are. When the two have settled a time to talk by video, give it as meeting_at: a Google Meet room is opened, its link stands where you wrote {meet}, the email carries a calendar invitation both can accept, and this desk and the person's are both woken half an hour after the talk should end.",
    {
      person: z.string().describe("people/<person>"),
      text: z.string().describe("The introduction, as both will read it."),
      subject: z.string().describe("The subject of the introduction email."),
      for_team: z.string().describe("One to three lines in Korean for the Harper team's Slack: who is meeting whom, and what you expect."),
      forecast: z.string().optional().describe("Never sent. Needed when you have not recommended them to this company before: how likely a meeting really happens, on what grounds, and what could stop it."),
      meeting_at: z.string().optional().describe(`A time both have agreed to for a video talk, in ${TIME_ZONE}, such as "2026-12-29 20:00". Write {meet} in the text where the link should stand. Leave it out while the time is open or when they meet another way.`),
      meeting_minutes: z.number().int().min(10).max(180).optional().describe("How long they agreed to talk; 30 when left out."),
    },
    async (args) => {
      if (/\{(doc|call):/.test(args.text)) return refused("Not sent: a document or a call belongs to one side, and both would receive this link.");
      const meetingAt = args.meeting_at ? parseWhen(args.meeting_at, clock.now()) : null;
      if (args.meeting_at && (!meetingAt || meetingAt <= clock.now())) return refused(`Not sent: "${args.meeting_at}" is not a time to come that this tool understands. Use "2026-12-29 20:00".`);
      if (meetingAt && !args.text.includes(MEET_MARK)) return refused(`Not sent: with meeting_at, write ${MEET_MARK} in the text where the Google Meet link should stand.`);
      if (!meetingAt && args.text.includes(MEET_MARK)) return refused(`Not sent: ${MEET_MARK} stands for a room that is opened with meeting_at, and none was given.`);
      const pid = args.person.replace(/^people\//, "");
      const link = await store.link(id, pid);
      const person = await store.person(pid);
      if (!link || !person) return refused(`${args.person} is not in a conversation with this search.`);
      if (person.suppressed) return refused(`Not sent: ${person.name} asked not to be contacted on ${fmt(person.suppressed.at)}.`);
      if (throughOwnHarper(await store.messages(`people/${pid}`))) return refused(`Not sent: ${person.name} is a member of Harper. The two are introduced the moment the company decides to meet them, in its own conversation with Harper.`);
      if (!link.consent?.named) return refused(`Not sent: there is no record that ${person.name} agreed the company may learn who they are. Their Harper records it when they do.`);
      const search = (await store.search(id))!;
      if (search.suppressed) return refused(`Not sent: ${search.company} asked Harper to stop writing on ${fmt(search.suppressed.at)}.`);
      if (!search.contacts.length) return refused(`Not sent: there is no email address on file for ${search.company}.`);
      const shown = (await store.ledgerOfSearch(id)).some((l) => l.person === pid && l.kind === "recommendation" && l.forecast);
      if (!shown && !args.forecast?.trim()) return refused(`Not sent: ${person.name} was never recommended to this company, so this is where the company learns of them. Send it again with \`forecast\`.`);
      const to = [...search.contacts.map((c) => c.email), personAddress(person, await store.messages(`people/${pid}`))];
      // Every refusal is above: a room is opened only for a mail that is going out.
      let room = "";
      if (meetingAt) {
        try {
          room = await world.openMeetRoom();
        } catch (error) {
          return refused(`Not sent: no Google Meet room could be opened (${(error as Error).message}). Nothing reached either of them. Send it without meeting_at and say who sends the link, or ask the team.`);
        }
      }
      const minutes = args.meeting_minutes ?? 30;
      const after = meetingAt ? new Date(meetingAt.getTime() + (minutes + MEETING_AFTER_MINUTES) * 60_000) : null;
      const sent = await post({ party: "client", who: `${search.contacts.map((c) => c.name).join(", ")} and ${person.name}`, channel: "email", text: args.text.split(MEET_MARK).join(room), subject: args.subject, to, introFor: `people/${pid}`, forTeam: args.for_team, ...(meetingAt ? { meta: { meeting: { at: meetingAt.toISOString(), minutes: args.meeting_minutes ?? 30, link: room } } } : {}) }, async (messageId) => {
        if (meetingAt && after) {
          // The talk itself is theirs alone; what Harper does is ask each of them afterwards, while it is fresh.
          const now = clock.now().toISOString();
          const met = `The video talk between ${person.name} and ${search.company} was set for ${fmt(meetingAt)}, ${minutes} minutes, at ${room}. It should have ended half an hour ago.`;
          await store.enqueue({ desk: `people/${pid}` as DeskId, at: after.toISOString(), kind: "timer", from: "the meeting set with the introduction", text: `${met} Ask ${person.name} how it went and what they want next.` }, now);
          await store.enqueue({ desk, at: after.toISOString(), kind: "timer", from: "the meeting set with the introduction", text: `${met} Ask ${search.company} how it went and what they want next.` }, now);
        }
        if (shown) return;
        await store.addLedger({ at: clock.now().toISOString(), search: id, person: pid, ref: person.refs[0] ?? pid, name: person.name, kind: "recommendation", text: "Introduced to the company by name in an email both received.", forecast: args.forecast, messageId }, wakeId);
      });
      if ("isError" in sent) return sent;
      // The company reads this mail itself, and its conversation with Harper shows the introduction from the record.
      const known = request ? " The company has this mail, and its own conversation with Harper and its page show the introduction from the record, so nothing more needs sending to it about this. SEARCH.md still reads as you wrote it before the introduction until your next `send` replaces it." : "";
      if (!meetingAt || !after) return text(`${(sent.content[0] as { text: string }).text}${known}`);
      return text(`${(sent.content[0] as { text: string }).text}${known} A Google Meet room is open for ${fmt(meetingAt)}, ${minutes} minutes: ${room}. The email carries the calendar invitation for it. This desk and ${person.name}'s are woken ${fmt(after)}, half an hour after it should end.`);
    },
  );

  const recordOutcome = tool(
    "record_outcome",
    "Record what the company made of a person or decided about them, or what became of a meeting. Call it each time one of these happens. It is how Harper learns what this company likes and whether its recommendations lead to meetings.",
    {
      name: z.string(),
      profile: z.string().describe("Their public profile link, as you gave it when you showed them."),
      what: z
        .enum(OUTCOMES)
        .describe('"wants_to_meet" and "passed": the company\'s answer about someone you recommended or they asked for. "example_liked", "example_maybe" (they would talk, but not first) and "example_not_it": what it made of a profile you showed only to settle the direction, which promises nothing about that person. "meeting_set": a time is agreed. "met": the meeting took place. "fell_through": the company wanted to meet and it will not happen.'),
      why: z.string().describe("The reason, as they gave it, and what you make of it."),
      for_team: z.string().describe("One to three lines in Korean for the Harper team's Slack."),
    },
    async (given) => {
      const args = told(given);
      const person = await store.findPerson(args.profile, args.name);
      await store.addLedger({ at: clock.now().toISOString(), search: id, person: person?.id, ref: args.profile, name: args.name, kind: args.what as LedgerKind, text: args.why }, wakeId);
      await report(args.for_team);
      const before = (await store.ledgerOfSearch(id)).filter((l) => l.forecast && (l.ref === normalizeRef(args.profile) || (person && l.person === person.id))).at(-1);
      return text(`Recorded.${before ? ` Your forecast when you ${before.kind === "recommendation" ? "recommended" : "showed"} them: ${before.forecast}` : ""}`);
    },
  );

  const scorePeople = tool(
    "score_people",
    "Note where people stand on the criteria of this search (the `## ` headings in its CRITERIA.md), and why. It is kept as your memory of how you saw each of them: an earlier placing stays on file beside the new one, and `scores/` is written anew at once. It chooses nobody and is never added up. Nothing leaves this search.",
    {
      placings: z
        .array(
          z.object({
            criterion: z.string().describe("The heading in CRITERIA.md, as written there."),
            people: z.array(
              z.object({
                name: z.string(),
                profile: z.string().optional().describe("Their public page, as at the head of their file in `pool/`, or `candid:<id>` for someone in Harper's people data without one. Give it once in a call; it can be left out for someone already placed in this search, when no one else there has the name."),
                score: z.number().int().min(1).max(10).nullable().describe("How much of it they have on the scale under the heading, 1 to 10, whether or not this search needs that much. null when what you have read doesn't tell: that is not a low score."),
                reason: z.string().describe("What in their work or history puts them there, or, for null, what would settle it. In Korean."),
                basis: z.string().describe('What you had read when you judged: "명단 한 줄", "논문 두 편 본문", "12/18 통화".'),
              }),
            ),
          }),
        )
        .min(1),
    },
    async (args) => {
      const file = path.join(view.root, desk, "CRITERIA.md");
      const criteria = criteriaIn(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
      const wrong = args.placings.map((p) => p.criterion).filter((n) => !criteria.some((c) => c.name === n.replace(/\s+/g, " ").trim()));
      if (wrong.length) return refused(`Nothing was saved. CRITERIA.md has no heading "${wrong.join('", "')}". It has: ${criteria.map((c) => c.name).join(", ") || "none yet"}.`);
      const before = await store.placings(id);
      const given = args.placings.flatMap((p) => p.people.map((x) => ({ ...x, criterion: criteria.find((c) => c.name === p.criterion.replace(/\s+/g, " ").trim())! })));
      // Someone named with their page once in a call needs no page under the other criteria.
      const pages = new Map<string, Set<string>>();
      for (const g of given) if (g.profile) pages.set(g.name, (pages.get(g.name) ?? new Set()).add(g.profile));
      const refs = await store.placedRefs(before, given.map((g) => ({ name: g.name, profile: g.profile ?? (pages.get(g.name)?.size === 1 ? [...pages.get(g.name)!][0] : undefined) })));
      const lost = [...new Set(given.filter((_, i) => !refs[i]).map((g) => g.name))];
      const unsaved = `Give \`profile\` for ${lost.join(", ")}: they are not placed in this search yet, or more than one person there has the name.`;
      if (lost.length === new Set(given.map((g) => g.name)).size) return refused(`Nothing was saved. ${unsaved}`);
      const at = clock.now().toISOString();
      const rows: Placing[] = given.flatMap((g, i) => !refs[i] ? [] : ({ at, ref: refs[i]!, name: g.name, criterion: g.criterion.name, scale: g.criterion.scale, score: g.score, reason: g.reason, basis: g.basis }));
      await store.addPlacings(id, rows, wakeId);
      const was = standing(before);
      const moved = rows.flatMap((r) => {
        const old = was.get(r.ref)?.on.get(r.criterion)?.at(-1);
        return old && old.score !== r.score ? [`- ${r.name}, ${r.criterion}: ${mark(old.score)} → ${mark(r.score)} (it said: ${old.reason.replace(/\s+/g, " ")})`] : [];
      });
      const now = await store.placings(id);
      await writeScores(store, view);
      return text([...(lost.length ? [`Not saved for ${lost.join(", ")}. ${unsaved}`] : []), `Noted ${rows.length}. Where everyone in this search stands now:`, spread(criteria, now).join("\n"), ...(moved.length ? [`Placed differently from before:\n${moved.join("\n")}`] : [])].join("\n\n"));
    },
  );

  const knownPeople = tool(
    "known_people",
    "Search everyone Harper has read about or talked with before, for any company: their files in `pool/`, whether Harper is talking with them or they asked not to be contacted, and what they said they would want to hear about. It also finds the lines in `library/` that hold the words: labs, teams and fields Harper has gone through, with people not yet looked at closely. Give words that would appear there: employers, products, skills, kinds of work, in Korean and English. People matching more of them come first, each with the opening of their file and the lines that hold the words; the whole files are in your folder.",
    { words: z.array(z.string().min(2)).min(1) },
    async (args) => {
      const low = args.words.map((w) => w.toLowerCase());
      const holds = (line: string) => low.some((w) => line.toLowerCase().includes(w));
      const [files, wishes] = await Promise.all([store.filesWith("pool/", args.words, 40), store.matchingFiles()]);
      const wishOf = new Map(wishes.map((f) => [f.path.split("/")[1], f.body.trim()]));
      const people = await store.peopleAtAny(files.flatMap((f) => f.pages ?? []));
      const rows: { hits: number; text: string }[] = [];
      const add = (hits: number, file: { path?: string; body: string }, person?: PersonRec) => {
        const wish = person && wishOf.get(person.id);
        const [opening, rest] = [file.body.trim().slice(0, 600), file.body.trim().slice(600)];
        const lines = rest.split("\n").filter(holds).slice(0, 5).map((l) => `… ${l.trim().slice(0, 300)}`);
        const standing = !person ? "" : person.suppressed ? "(Asked not to be contacted.)" : `(Harper has a conversation with them: people/${person.id}.)`;
        rows.push({ hits, text: [file.path, [opening, ...lines].join("\n"), wish && `What they would want to hear about:\n${wish.slice(0, 1200)}`, standing].filter(Boolean).join("\n\n") });
        if (person) wishOf.delete(person.id);
      };
      for (const f of files) {
        const refs = refsIn(f.body);
        add(f.hits, f, people.find((p) => p.refs.some((r) => refs.includes(normalizeRef(r)))));
      }
      // People found only by what they said they would want.
      for (const [pid, wish] of [...wishOf]) {
        const person = holds(wish) ? await store.person(pid) : undefined;
        if (!person) continue;
        const file = await store.poolFileOf(person);
        add(low.filter((w) => wish.toLowerCase().includes(w)).length, { path: file.body && file.path, body: file.body ?? `# ${person.name}` }, person);
      }
      const library = (await store.searchLibrary(args.words, 12)).map((f) => `${f.path}:\n${f.lines.slice(0, 12).map((l) => l.trim().slice(0, 400)).join("\n")}${f.lines.length > 12 ? `\n(${f.lines.length - 12} more lines there)` : ""}`);
      if (!rows.length && !library.length) return text("Nobody on file matches any of these.");
      // Cut lists say so, and how to see the rest.
      const more = rows.length > 25 || files.length >= 40 ? [`${Math.min(rows.length, 25)} of ${rows.length}${files.length >= 40 ? "+" : ""} people shown, those matching the most words first. Narrower or other words find the rest.`] : [];
      return text([...rows.sort((a, b) => b.hits - a.hits).slice(0, 25).map((r) => r.text), ...more, ...(library.length ? [`In the library:\n\n${library.join("\n\n")}`] : [])].join("\n\n---\n\n"));
    },
  );

  const closeSearch = tool(
    "close_search",
    "Record that this search is over: filled, withdrawn, or ended because the people it needs can't be had on its terms. Close with everyone involved first; the desk can still write after this.",
    { why: z.string(), for_team: z.string().describe("One to three lines in Korean for the Harper team's Slack: how it ended and what it taught.") },
    async (args) => {
      await store.updateSearch(id, { closedAt: clock.now().toISOString() });
      await report(args.for_team);
      // Closing changes nothing that waits: say what does, so that nothing goes out for a search that is over.
      const people = await store.linksOfSearch(id);
      const waiting = [];
      for (const d of [desk, ...people.map((l) => `people/${l.person}` as DeskId)])
        for (const m of await store.messages(d)) if (m.desk === d && m.delivery === "held" && m.party !== "team") waiting.push(`- to ${m.who} (${d}), written ${fmt(m.ts)}`);
      return text(
        [
          `Closed: ${args.why}`,
          waiting.length ? `Still held for the team's release:\n${waiting.join("\n")}\nTake back what should not go out now: \`take_back\`.` : "",
          people.length ? `The people this search talked with hear of it only from you, through their Harpers (\`tell\`): ${people.map((l) => `people/${l.person}`).join(", ")}.` : "",
        ].filter(Boolean).join("\n\n"),
      );
    },
  );

  if (request) return [send, askCompany, takeBack, askTeam, knownPeople, scorePeople, canReach, openConversation, tell, introduce, recordOutcome, closeSearch, wake, cancelWake];
  return [send, takeBack, writeDocument, setUpCall, dropCall, askTeam, knownPeople, scorePeople, canReach, openConversation, tell, introduce, recordOutcome, closeSearch, wake, cancelWake];
}
