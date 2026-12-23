/**
 * The tools that cross from one person to another (src/lib/connections/README.md). Everything else about a request
 * or a room is a file Harper reads and writes; these seven exist because their effect lands on someone else:
 * another person's Harper is woken, a name is disclosed, a request becomes visible to everyone, an invitation is sent.
 *
 * Finding people and asking them happen in Harper's runs without the asker (APART): the profiles those two read are of
 * people who have agreed to nothing yet, and a reply written in the same turn told the asker about them.
 *
 * Each tool checks nothing about quality. What it enforces is who may decide: a yes, a meeting and opening a
 * request are the person's own decisions, so they need a message of theirs behind the turn (theirWord).
 */
import { HARPER_TOOL_DESCRIPTIONS as D } from "@/lib/llm/toolDescriptions";
import { CANNOT_ASK, findPeopleForRequest, mayReachPerson, readPersonCards, renderPersonCard, keptFromAskingSide } from "@/lib/connections/people";
import {
  ConnectionError, FOUND_FILE, LOOKING_FILE, QUESTIONS_FILE, REQUEST_FILE, SHARE_FILE, agreeToHiring, answerAsk, answerPerson, askPeople, closeRequest, loadRequest, passNote, personRef,
  askingSide, notEnded, requestFile, startLooking, waitingForDecision, type Wake,
} from "@/lib/connections/requests";
import { guestFor, mailAddress, memberByEmail } from "@/lib/connections/guests";
import { AFTER_MEETING_MINUTES, BEFORE_MEETING_HOURS, cancelMeeting, inviteBoth, readerOf, setMeeting, type Invited } from "@/lib/connections/meetings";
import { askRates, ratesLine } from "@/lib/connections/rates";
import { widenSearch } from "@/lib/connections/widerSearch";
import { requestChanged, turnOf } from "@/lib/connections/hiringDesk";
import { knownToAsker } from "@/lib/connections/state";
import { askAtPath, personAmong, requestAtPath, type RequestAtPath } from "@/lib/connections/resolve";
import { connectionStore, peopleWithConnections } from "@/lib/connections/store";
import { openViews } from "@/lib/connections/views";
import { deliverWakes } from "@/lib/career/harper/connectionWakes";
import { wordNote, wordReason, type CrossingNote } from "@/lib/career/harper/crossingNote";
import { formatEventTime } from "@/lib/career/events/render";
import type { HarperChannel } from "../types";
import type { HarperToolContext, HarperToolDefinition } from "./registry";
import { ALL_CHANNELS, HarperToolInputError, bool, int, list, objectItems, oneOf, owner, params, record, str, text } from "./shared";

/** People shown by one find_people call. */
const FIND_DEFAULT = 8;
const FIND_MOST = 20;

type Result = { ok: boolean; status?: string; modelOutput: string };

/** Runs one tool body; a boundary the connections code refused comes back as what was not done and why. */
async function attempt(context: HarperToolContext, work: (scope: { admin: ReturnType<typeof owner>["admin"]; userId: string; store: Awaited<ReturnType<typeof connectionStore>> }) => Promise<Result>, folder?: () => string | undefined): Promise<Result> {
  if (!context.workspace?.scope.connections) return { ok: false, status: "not_done", modelOutput: "Not done: this person does not have requests and rooms." };
  const { admin, userId } = owner(context);
  try {
    return await work({ admin, userId, store: await connectionStore(admin) });
  } catch (error) {
    if (!(error instanceof ConnectionError)) throw error;
    // The connections code names a request's files by its own folder; a room's request sits under the room.
    const place = folder?.();
    const message = place ? error.message.replace(/requests\/[^/\s]+\//g, place) : error.message;
    return { ok: false, status: "not_done", modelOutput: `Not done: ${message}` };
  }
}

/** The request at a path Harper wrote. A run kept to one folder (a room's conversation) reaches only that folder's requests. */
async function requestOf(context: HarperToolContext, store: Awaited<ReturnType<typeof connectionStore>>, userId: string, written: string) {
  const within = context.workspace?.scope.within;
  if (within && !written.trim().replace(/^\/+/, "").startsWith(within))
    throw new ConnectionError(`${written.trim()} is not a request of this room. Its requests are in ${within}requests/.`);
  return requestAtPath(store, userId, written);
}

async function wake(context: HarperToolContext, wakes: readonly Wake[]) {
  const later = context.afterReply ? wakes.filter(item => item.kind === "request_started") : [];
  context.afterReply?.push(...later);
  const now = wakes.filter(item => !later.includes(item));
  if (now.length) await deliverWakes(owner(context).admin, now);
}

/**
 * Whether this person's own words stand behind the call: a message of theirs started the turn, or they are in the
 * room as it runs. Narrower than authority.ts personBehindTurn: a reminder or a check they once asked for says
 * nothing about a person or a request that came up since, so a scheduled run decides none of these for them.
 */
const theirWord = (context: HarperToolContext) => Number(context.userMessageId) > 0 || Boolean(context.memberPresent);

function needed(value: unknown, name: string, what: string) {
  const written = text(value);
  if (!written) throw new HarperToolInputError(`${name} is needed: ${what}.`);
  return written;
}

/** The asking side did something on this request: for a full-time hire, the desk that looks for people hears it with what they said. */
const tellDesk = (context: HarperToolContext, admin: ReturnType<typeof owner>["admin"], store: Awaited<ReturnType<typeof connectionStore>>, request: RequestAtPath["bundle"]["request"]) =>
  requestChanged(admin, store, request.id, { said: theirWord(context) ? turnOf(context, request) : undefined, later: context.scheduleAfter });

/** The people of a request this side may name: for a full-time hire, those it was told of. */
const nameable = ({ request, pairs }: RequestAtPath["bundle"]) => pairs.filter(pair => knownToAsker(request, pair)).map(pair => pair.personId);

/** People for a full-time hire are looked for, judged and written to at the desk (hiringDesk.ts), with weeks to do it in. */
function lookedForElsewhere({ request }: RequestAtPath["bundle"], folder: string) {
  if (request.hiring) throw new ConnectionError(`${folder} is a full-time hire: you look for its people and write to them apart from this run, and what comes of it is written in ${folder}${FOUND_FILE} and wakes you.`);
}

/**
 * What the draft becomes for the other side, and the receipt's sentence about it (crossingNote.ts). `lost`: it could
 * not be written, so nothing of the draft goes.
 */
async function worded(context: HarperToolContext, store: Awaited<ReturnType<typeof connectionStore>>, at: { requestId: string; roomId: string | null }, note: Omit<CrossingNote, "requestId" | "said">) {
  const said = !theirWord(context) ? undefined
    : context.guestThread ? { guestId: owner(context).userId }
      : context.memberPresent ? { roomId: at.roomId ?? undefined }
        : { conversationId: context.conversationId, userMessageId: Number(context.userMessageId) };
  const words = await wordNote(owner(context).admin, store, { ...note, requestId: at.requestId, said });
  const receipt = !note.draft.trim() ? ""
    : words === null ? " Your note could not be put into words for them just now, so it did not go."
      : words ? ` What they read with it: "${words}"` : " Nothing in your note was for them to read, so it did not go.";
  return { words: words ?? "", lost: words === null, receipt };
}

const roomOf = (request: { home: { kind: string; id: string } }) => request.home.kind === "room" ? request.home.id : null;

/** Where the profiles of people who have agreed to nothing may be read: not in a turn the asker is in. */
const APART: HarperChannel[] = ["background"];
function apartFromTheAsker(context: HarperToolContext) {
  if (theirWord(context)) throw new ConnectionError("you look for people and ask them in a run of your own, apart from this conversation. set_request with asking starts it.");
}

async function findPeople(input: Record<string, unknown>, context: HarperToolContext): Promise<Result> {
  const written = needed(input.request, "request", "the request's folder, such as requests/<name>/");
  let at: RequestAtPath | undefined;
  return attempt(context, async ({ admin, userId, store }) => {
    apartFromTheAsker(context);
    at = await requestOf(context, store, userId, written);
    lookedForElsewhere(at.bundle, at.folder);
    const { request, pairs } = at.bundle;
    const wider = input.look_further === true ? await widenSearch(store, { requestId: request.id, actorId: userId, lookingFor: text(input.query) ?? "" }) : null;
    // Looking outside is Harper's own work in runs like this one. The record says since when, so a later run knows.
    const outside = `web_search (category "people") and open_url find people by their public work, and ask_people takes the mail address they publish for work. Whom you found, wrote to or left out goes in ${at.folder}${LOOKING_FILE}, which only runs like this one read. The person who asked knows that you are looking, and that has not changed: they hear from you when someone says yes.`;
    const also = wider && !wider.already
      ? `It is on record from now that you also look outside the people Harper knows for ${at.folder}. That looking is yours to do, in this run and the ones that follow: ${outside}`
      : request.widenedAt ? `You have also looked outside the people Harper knows since ${request.widenedAt.slice(0, 10)}: ${outside}` : "";
    // Saying so is all look_further does: the people on Harper were listed by the call before it, and are again by one without it.
    if (wider && !wider.already) return { ok: true, modelOutput: also };
    const [requestFileText, share] = await Promise.all([REQUEST_FILE, SHARE_FILE].map(name => store.readFile(requestFile(request.id, name))));
    const limit = Math.min(FIND_MOST, Math.max(1, Number(input.limit) || FIND_DEFAULT));
    const found = await findPeopleForRequest(admin, store, {
      query: text(input.query) ?? "",
      requestText: [requestFileText?.body, share?.body].filter(Boolean).join("\n"),
      exclude: pairs.map(pair => pair.personId),
      askingSide: [...new Set([userId, ...await askingSide(store, request)])],
      limit,
      from: Math.max(1, Math.floor(Number(input.from)) || 1),
    });
    const known = (await peopleWithConnections(store)).length;
    const rates = ratesLine(await askRates(store));
    if (!found.compared)
      return { ok: true, modelOutput: [`Nobody to show for ${at.folder}: of the ${known} people Harper knows, none is left whom you can ask for this request.`, also].filter(Boolean).join("\n\n") };
    const last = found.from + found.people.length - 1;
    if (!found.people.length)
      return { ok: true, modelOutput: [`Nobody further for ${at.folder}: all ${found.compared} people you can ask come before number ${found.from}.`, also].filter(Boolean).join("\n\n") };
    const two = (value: number) => value.toFixed(2);
    return {
      ok: true,
      modelOutput: [
        [
          `Numbers ${found.from} to ${last} of the ${found.compared} people you can ask for ${at.folder}, closest to the request first. None of them has been told anything.`,
          found.method === "meaning"
            ? `All ${found.compared} were compared with the request by what their profile and their MATCHING.md mean, in whatever language each is written, so another search with other words puts the same people in another order and finds nobody new.`
            : `Meaning could not be compared this time, so all ${found.compared} are ordered by the words they share with the request; a skill named in another language is missed.`,
          `Closeness is from 0 to 1: ${two(found.people[0].closeness)} for the first one here, ${two(found.people.at(-1)!.closeness)} for the last, ${two(found.median)} for the person in the middle of all ${found.compared}. Someone near the middle value is no closer to this request than people taken at random.`,
          last < found.compared ? `${found.compared - last} more follow; from ${last + 1} shows them.` : "These are all of them.",
        ].join(" "),
        ...found.people.map(({ card, closeness }) => `${renderPersonCard(card, "none")}\nCloseness to the request: ${two(closeness)}`),
        `These profiles are for your choice. The asking side hears about a person once that person said yes. ${rates}`,
        also,
      ].filter(Boolean).join("\n\n"),
    };
  }, () => at?.folder);
}

async function askThem(input: Record<string, unknown>, context: HarperToolContext): Promise<Result> {
  const written = needed(input.request, "request", "the request's folder, such as requests/<name>/");
  const people = (Array.isArray(input.people) ? input.people : []).map(record).map(item => ({ ref: text(item.person), email: text(item.email), name: text(item.name), why: text(item.why) ?? "", named: item.named === true, about: text(item.about) ?? undefined, link: text(item.link) ?? undefined }));
  if (!people.length || people.some(item => !item.ref === !item.email))
    throw new HarperToolInputError("people is needed: each with why, and either person (an id from find_people) or email (the address of someone who is not on Harper).");
  let at: RequestAtPath | undefined;
  return attempt(context, async ({ admin, userId, store }) => {
    apartFromTheAsker(context);
    at = await requestOf(context, store, userId, written);
    lookedForElsewhere(at.bundle, at.folder);
    const everyone = await peopleWithConnections(store);
    const unknown: string[] = [];
    /** How each person is named back to the run: by the id, with the address it gave beside it. */
    const label = new Map<string, string>();
    const guests = new Set<string>();
    const asker = await readerOf(admin, store, userId);
    const chosen: Array<{ personId: string; why: string; named?: boolean; about?: string; link?: string }> = [];
    for (const item of people) {
      if (item.email) {
        const email = mailAddress(item.email);
        if (!email) {
          unknown.push(`${item.email} — not a mail address`);
          continue;
        }
        // An address a member signed up with is that member, reached like any member.
        const member = await memberByEmail(admin, email);
        const personId = member
          ?? (await guestFor(store, { email, name: item.name, locale: asker.locale, timeZone: asker.timeZone, addedBy: userId })).id;
        if (!everyone.includes(personId)) guests.add(personId);
        label.set(personId, `${personRef(personId)} (${email})`);
        chosen.push({ personId, why: item.why, named: item.named, ...(member ? {} : { about: item.about, link: item.link }) });
        continue;
      }
      try {
        chosen.push({ personId: personAmong(everyone, item.ref!), why: item.why });
      } catch {
        unknown.push(`${item.ref} — not an id find_people gave`);
      }
    }
    const named = (personId: string) => label.get(personId) ?? personRef(personId);
    const { request } = at.bundle;
    const askers = [...new Set([userId, ...await askingSide(store, request)])];
    const reasoned = await Promise.all(chosen.map(async item => ({ ...item, why: await wordReason(admin, store, { requestId: request.id, personId: item.personId, draft: item.why }) })));
    const result = reasoned.length
      ? await askPeople(store, {
          requestId: request.id, actorId: userId, people: reasoned,
          mayReach: async personId => await mayReachPerson(admin, store, personId)
            ?? (await keptFromAskingSide(admin, store, personId, askers) ? CANNOT_ASK : null),
        })
      : { outcomes: [], wakes: [] };
    await wake(context, result.wakes);
    const asked = result.outcomes.filter(item => item.asked);
    const byMail = asked.filter(item => guests.has(item.personId));
    return {
      ok: asked.length > 0,
      modelOutput: [
        asked.length ? `Asked ${asked.map(item => named(item.personId)).join(", ")} for ${at.folder}. Each one's side has SHARE.md and why you thought of them, worded for them from your draft and what is known of them; their answers will wake you, and ${at.folder}people.md shows where each stands. The asking side knows that you are looking; whom you asked and how many is not told them until someone says yes.` : `Nobody was asked for ${at.folder}.`,
        byMail.length ? `${byMail.map(item => named(item.personId)).join(", ")} ${byMail.length > 1 ? "are" : "is"} not on Harper: you write to them by mail in a run of their own, within their contact hours, and they answer by replying to that mail. They do not have to sign up for any of it.` : "",
        ...result.outcomes.filter(item => !item.asked).map(item => `Not asked: ${named(item.personId)} — ${item.why}.`),
        ...unknown.map(line => `Not asked: ${line}.`),
      ].filter(Boolean).join("\n"),
    };
  }, () => at?.folder);
}

async function answerTheAsk(input: Record<string, unknown>, context: HarperToolContext): Promise<Result> {
  const written = needed(input.ask, "ask", "the file of the request, such as asks/<name>.md");
  const answer = text(input.answer);
  if (answer !== "yes" && answer !== "no") throw new HarperToolInputError('answer is "yes" or "no".');
  return attempt(context, async ({ admin, userId, store }) => {
    if (context.workspace?.scope.within) throw new ConnectionError("Requests that reached a member are theirs alone and are not in a room.");
    const ask = await askAtPath(store, userId, written);
    // Nobody asked them: they can step forward only on an open request they are shown (open/).
    if (!ask.pair && !(await openViews(admin, store, userId)).some(open => open.requestId === ask.request.id))
      throw new ConnectionError(`${written.trim()} is not a request that reached this person. Those are the files in asks/, and the open ones in open/.`);
    const draft = text(input.note) ?? "";
    // A no that is Harper's own call keeps its reason on this side, and a yes without them is refused below.
    const { words, receipt } = theirWord(context) && !ask.request.closedAt
      ? await worded(context, store, { requestId: ask.request.id, roomId: null }, { personId: userId, from: "person", decision: answer, draft })
      : { words: draft, receipt: "" };
    const result = await answerAsk(store, {
      requestId: ask.request.id, personId: userId, answer, by: theirWord(context) ? "person" : "harper", note: words,
    });
    await wake(context, result.wakes);
    const file = `asks/${ask.name}.md`;
    if (answer === "no") return { ok: true, modelOutput: `Answered no on ${file}. The asking side is told it is not now${theirWord(context) ? "" : ", without who decided and without your reason, which stays in this file"}.${receipt}` };
    return {
      ok: true,
      modelOutput: ask.pair
        ? `Answered yes on ${file}. The asking side now has this person's name and profile, not their contact; their decision will wake you, and when it comes is not known.${receipt}`
        : `Raised this person's hand on ${file} (it was open/${ask.name}.md). The asking side now has their name and profile, not their contact; their decision will wake you, and when it comes is not known.${receipt}`,
    };
  });
}

async function answerThePerson(input: Record<string, unknown>, context: HarperToolContext): Promise<Result> {
  const written = needed(input.request, "request", "the request's folder, such as requests/<name>/");
  const ref = needed(input.person, "person", "the id people.md shows, such as p_1a2b3c4d");
  const decision = text(input.decision);
  if (decision !== "meet" && decision !== "pass") throw new HarperToolInputError('decision is "meet" or "pass".');
  let at: RequestAtPath | undefined;
  return attempt(context, async ({ admin, userId, store }) => {
    at = await requestOf(context, store, userId, written);
    const personId = personAmong(nameable(at.bundle), ref);
    const draft = text(input.note) ?? "";
    const { words, receipt } = await worded(context, store, { requestId: at.bundle.request.id, roomId: roomOf(at.bundle.request) }, { personId, from: "requester", decision, draft });
    const result = await answerPerson(store, {
      requestId: at.bundle.request.id, personId, decision, actorId: userId, byPerson: theirWord(context), note: words,
    });
    await wake(context, result.wakes);
    await tellDesk(context, admin, store, at.bundle.request);
    if (decision === "pass") return { ok: true, modelOutput: `${personRef(personId)} is told that ${at.folder} will not go ahead with them.${receipt}` };
    const [card] = await readPersonCards(admin, store, [personId]);
    const who = [card?.name, card?.email].filter(Boolean).join(", ") || personRef(personId);
    // Whoever else said yes is the one most easily forgotten now that the asker has someone.
    const left = waitingForDecision(await loadRequest(store, at.bundle.request.id) ?? at.bundle).map(pair => `${personRef(pair.personId)} (said yes on ${(pair.answeredAt ?? pair.startedAt).slice(0, 10)})`);
    const others = left.length
      ? ` ${left.length === 1 ? `${left[0]} also said yes and still waits` : `${left.join(", ")} also said yes and still wait`} for this side's decision; nothing tells ${left.length === 1 ? "them" : "any of them"} about this one, and ${left.length === 1 ? "they hear" : "each hears"} only when this side decides to meet or to pass.`
      : "";
    return {
      ok: true,
      modelOutput: `Connected on ${at.folder}: ${who}. Each side now has the other's name and contact, which ${at.folder}people.md shows, and they are being told in their own conversation with you. That is all that has happened: no meeting is set, and nothing has been sent to either of them about it.${others}${receipt}`,
    };
  }, () => at?.folder);
}

/** Who got the invitation by mail and who did not, as the run reads it. */
function invitedText(invited: readonly Invited[], personId: string, from: "requester" | "person", cancelled: boolean) {
  const name = (item: Invited) => item.personId === personId ? (from === "person" ? "this person" : "the other person") : from === "person" ? "the asking side" : "the person on your side";
  const what = cancelled ? "The cancellation" : "A calendar invitation with the link";
  const sent = invited.filter(item => item.sent);
  const missed = invited.filter(item => !item.sent);
  return [
    sent.length ? `${what} went by mail to ${sent.map(item => `${name(item)}${item.email ? ` (${item.email})` : ""}`).join(" and ")}.` : "",
    missed.length ? `No mail went to ${missed.map(name).join(" or ")} (a test account, a place mail is not sent from, or the mail failed), so ${missed.length > 1 ? "they have" : `${name(missed[0])} has`} it only from what their own Harper says.` : "",
  ].filter(Boolean).join(" ");
}

async function setTheMeeting(input: Record<string, unknown>, context: HarperToolContext): Promise<Result> {
  const about = needed(input.about, "about", "the request's folder or the asks/<name>.md file");
  const cancel = input.cancel === true;
  const startText = text(input.start);
  if (!cancel && !startText) throw new HarperToolInputError("start is needed: the time the meeting starts, with its UTC offset, such as 2026-12-24T15:00:00+09:00.");
  if (startText && !/(Z|[+-]\d{2}:?\d{2})$/i.test(startText)) throw new HarperToolInputError("start needs its UTC offset, such as 2026-12-24T15:00:00+09:00: the two may be in different time zones.");
  const minutes = input.minutes === undefined || input.minutes === null ? 30 : Number(input.minutes);
  let folder: string | undefined;
  return attempt(context, async ({ admin, userId, store }) => {
    let side: { requestId: string; personId: string; actorId: string; from: "requester" | "person" };
    let place: string;
    let asking: RequestAtPath["bundle"]["request"] | null = null;
    if (/^\/?asks\//.test(about.trim())) {
      if (context.workspace?.scope.within) throw new ConnectionError("Requests that reached a member are theirs alone and are not in a room.");
      const ask = await askAtPath(store, userId, about);
      side = { requestId: ask.request.id, personId: userId, actorId: userId, from: "person" };
      place = `asks/${ask.name}.md`;
    } else {
      const at = await requestOf(context, store, userId, about);
      folder = at.folder;
      side = { requestId: at.bundle.request.id, personId: personAmong(nameable(at.bundle), needed(input.person, "person", "whom the meeting is with, by the id people.md shows")), actorId: userId, from: "requester" };
      place = `${at.folder} with ${personRef(side.personId)}`;
      asking = at.bundle.request;
    }
    const zone = context.workspace?.scope.timeZone || "Asia/Seoul";
    const when = (meeting: { start: string; end: string }) => `${formatEventTime(meeting.start, zone)} to ${formatEventTime(meeting.end, zone).slice(11)} ${zone} (starts ${meeting.start})`;
    if (cancel) {
      const result = await cancelMeeting(store, side);
      const invited = await inviteBoth(admin, store, { request: result.request, pair: result.pair, meeting: result.meeting, cancelled: true });
      await wake(context, result.wakes);
      if (asking) await tellDesk(context, admin, store, asking);
      return { ok: true, modelOutput: `The meeting for ${place} (${when(result.meeting)}) is called off. ${invitedText(invited, side.personId, side.from, true)} The other side is being told in their own conversation with you. The two stay connected.` };
    }
    const result = await setMeeting(store, { ...side, start: new Date(startText!), minutes });
    if (!result.changed) return { ok: true, modelOutput: `The meeting for ${place} already stands at that time: ${when(result.meeting)}, ${result.meeting.link}. Nothing changed and nothing was sent.` };
    const invited = await inviteBoth(admin, store, { request: result.request, pair: result.pair, meeting: result.meeting, moved: result.moved });
    await wake(context, result.wakes);
    if (asking) await tellDesk(context, admin, store, asking);
    const early = Date.parse(result.meeting.start) - Date.now() > BEFORE_MEETING_HOURS * 3_600_000;
    return {
      ok: true,
      modelOutput: `The meeting for ${place} is ${result.moved ? "moved" : "set"}: ${when(result.meeting)}, on Google Meet at ${result.meeting.link}${result.moved ? " (the same link as before)" : ""}. ${invitedText(invited, side.personId, side.from, false)} The other side is being told in their own conversation with you. You are woken ${early ? `${BEFORE_MEETING_HOURS} hours before it starts and ` : ""}${AFTER_MEETING_MINUTES} minutes after it ends${early ? "" : `; it starts within ${BEFORE_MEETING_HOURS} hours, so there is no wake before it`}.`,
    };
  }, () => folder);
}

async function passTheNote(input: Record<string, unknown>, context: HarperToolContext): Promise<Result> {
  const about = needed(input.about, "about", "the request's folder or the asks/<name>.md file");
  const draft = needed(input.note, "note", "the words to pass on");
  const unsent = (lost: boolean) => new ConnectionError(lost
    ? "the note could not be put into words for them just now. Try it once more."
    : "nothing in the note was for them to read: they know it already, or it is this side's own.");
  let folder: string | undefined;
  return attempt(context, async ({ admin, userId, store }) => {
    if (/^\/?asks\//.test(about.trim())) {
      if (context.workspace?.scope.within) throw new ConnectionError("Requests that reached a member are theirs alone and are not in a room.");
      const ask = await askAtPath(store, userId, about);
      const { words, lost } = await worded(context, store, { requestId: ask.request.id, roomId: null }, { personId: userId, from: "person", decision: null, draft });
      if (!words) throw unsent(lost);
      const result = await passNote(store, { requestId: ask.request.id, personId: userId, from: "person", actorId: userId, note: words });
      await wake(context, result.wakes);
      return { ok: true, modelOutput: `Passed to the asking side of asks/${ask.name}.md, in these words: "${words}" An answer will wake you.` };
    }
    // An open request this person has not raised a hand on has no line to its asking side yet.
    if (/^\/?open\//.test(about.trim())) throw new ConnectionError(`${about.trim()} is an open request this person has not raised a hand on, so there is nobody to pass a note to yet. A question or condition goes with the hand: answer_ask yes with the note. That gives the asking side their name and profile, so it is theirs to say.`);
    const at = await requestOf(context, store, userId, about);
    folder = at.folder;
    const personId = personAmong(nameable(at.bundle), needed(input.person, "person", "whom the note goes to, by the id people.md shows"));
    const pair = at.bundle.pairs.find(item => item.personId === personId)!;
    notEnded(pair);
    const { words, lost } = await worded(context, store, { requestId: at.bundle.request.id, roomId: roomOf(at.bundle.request) }, { personId, from: "requester", decision: null, draft });
    if (!words) throw unsent(lost);
    const result = await passNote(store, { requestId: at.bundle.request.id, personId, from: "requester", actorId: userId, note: words });
    await wake(context, result.wakes);
    await tellDesk(context, admin, store, at.bundle.request);
    return { ok: true, modelOutput: `Passed to ${personRef(personId)}'s side for ${at.folder}, in these words: "${words}" An answer will wake you.` };
  }, () => folder);
}

async function setTheRequest(input: Record<string, unknown>, context: HarperToolContext): Promise<Result> {
  const written = needed(input.request, "request", "the request's folder, such as requests/<name>/");
  const state = text(input.state);
  if (state !== "hiring" && state !== "asking" && state !== "open" && state !== "closed") throw new HarperToolInputError('state is "hiring", "asking", "open" or "closed".');
  let at: RequestAtPath | undefined;
  return attempt(context, async ({ admin, userId, store }) => {
    at = await requestOf(context, store, userId, written);
    const requestId = at.bundle.request.id;
    if (state === "hiring") {
      const already = Boolean(at.bundle.request.hiring);
      const request = await agreeToHiring(store, {
        requestId, actorId: userId, byPerson: theirWord(context), terms: text(input.note) ?? "",
        company: needed(input.company, "company", "the name of the company that is hiring"),
      });
      await tellDesk(context, admin, store, request);
      const shared = Boolean((await store.readFile(requestFile(requestId, SHARE_FILE)))?.body.trim());
      return {
        ok: true,
        modelOutput: already ? `${at.folder} is a full-time hire since ${request.hiring!.since.slice(0, 10)}; nothing changed.${shared ? "" : ` There is no ${SHARE_FILE} yet: it is what people are told, so nobody is written to until it is there.`}`
          : `${at.folder} is a full-time hire for ${request.hiring!.company} from now on, and looking for people has started from ${REQUEST_FILE} and what they said. It is your own work, done between their messages over days to weeks: finding, judging and writing to people. ${SHARE_FILE} is what people are told of the opening first${shared ? "" : ", so nobody is written to until it is there"}; what they ask after that is answered from what ${REQUEST_FILE} says may be told. What you have for them to read comes in ${at.folder}${FOUND_FILE} and wakes you; what you still need from them to find the right people comes in ${at.folder}${QUESTIONS_FILE}. Nobody has been written to yet, and nothing is known yet: not whether anyone fits, and not who.`,
      };
    }
    if (state === "closed") {
      const { words, receipt } = await worded(context, store, { requestId, roomId: roomOf(at.bundle.request) }, { from: "requester", decision: "closed", draft: text(input.note) ?? "" });
      // Closed in a run without them after silence had brought the decision: that they did not answer is the fact the people waiting get.
      const unanswered = !theirWord(context) && at.bundle.request.quietLooks > 0;
      const result = await closeRequest(store, { requestId, actorId: userId, why: words, unanswered });
      await wake(context, result.wakes);
      await tellDesk(context, admin, store, at.bundle.request);
      return { ok: true, modelOutput: `${at.folder} is closed. ${result.wakes.length ? `${result.wakes.length} who said yes and were waiting are being told${unanswered ? " that the asking side did not answer and nothing was decided about them" : ""}.${receipt}` : "Nobody was waiting on it."}` };
    }
    const { request: now, wakes } = await startLooking(store, {
      requestId, reach: state === "open" ? "open" : "asked", actorId: userId, byPerson: theirWord(context),
    });
    await wake(context, wakes);
    await tellDesk(context, admin, store, now);
    if (now.hiring) return {
      ok: true,
      modelOutput: now.reach === "open"
        ? `${at.folder} goes on as a full-time hire, and anyone on Harper can also see its ${SHARE_FILE} and raise a hand; you see those people first, like the ones you write to.`
        : `${at.folder} goes on as a full-time hire, known only to the people you write to.`,
    };
    const shown = state === "open"
      ? `${at.folder} is open: anyone on Harper can see its SHARE.md and raise a hand. People who do appear in ${at.folder}people.md, apart from the ones you ask.`
      : `${at.folder} is known only to the people you ask.`;
    const started = `${state === "open" ? "You also look" : "You look"} for people and ask them yourself, in a run of your own that starts after this reply and takes a few minutes. So nothing is known here yet: not whether anyone fits, and not who. That run ends one of two ways. People were asked: they answer in their own time, a first answer usually takes days, and you are woken when someone says yes. Or nobody was, because nobody you found is worth asking as the request stands: then the person who asked hears that from you within minutes of this reply, with what would change it.`;
    const going = now.lookingSince === null ? `It is a draft of yours until they ask for it: nobody is looked for yet.`
      : theirWord(context) ? `Looking was already going on with ${REQUEST_FILE} and ${SHARE_FILE} as they are, so nothing new starts. It comes back to you when someone answers, and by itself after some quiet days.` : "";
    return { ok: true, modelOutput: wakes.length ? `${shown} ${started}` : `${shown} ${going}`.trim() };
  }, () => at?.folder);
}

const person = str("An id like p_1a2b3c4d.");

export const CONNECTION_TOOLS: HarperToolDefinition[] = [
  {
    name: "find_people",
    description: D.find_people,
    parameters: params({ request: str(), query: str(), limit: int(`How many to show (default ${FIND_DEFAULT}, at most ${FIND_MOST}).`), from: int("The number to start at, to see the people after the ones already shown (default 1)."), look_further: bool() }, ["request"]),
    channels: APART, legacy: [], connections: true,
    execute: findPeople,
  },
  {
    name: "ask_people",
    description: D.ask_people,
    parameters: params({ request: str(), people: list(undefined, objectItems({ person, email: str("The mail address of someone who is not on Harper, in place of person."), name: str("With email: their name."), named: bool("With email: true when the person who asked gave this name or address themselves, so they know whom you write to. Left out for someone you found, who stays unknown to them until a yes."), about: str("With email: who they are in a line or two, from what they publish themselves. Harper has no profile of theirs, so this is what the person who asked reads about them once they say yes."), link: str("With email: the page of their own that says so."), why: str() }, ["why"])) }, ["request", "people"]),
    channels: APART, legacy: [], connections: true,
    execute: askThem,
  },
  {
    name: "answer_ask",
    description: D.answer_ask,
    parameters: params({ ask: str(), answer: oneOf(["yes", "no"]), note: str() }, ["ask", "answer"]),
    channels: ALL_CHANNELS, legacy: [], connections: true,
    execute: answerTheAsk,
  },
  {
    name: "answer_person",
    description: D.answer_person,
    parameters: params({ request: str(), person, decision: oneOf(["meet", "pass"]), note: str() }, ["request", "person", "decision"]),
    channels: ALL_CHANNELS, legacy: [], connections: true,
    execute: answerThePerson,
  },
  {
    name: "pass_note",
    description: D.pass_note,
    parameters: params({ about: str(), person, note: str() }, ["about", "note"]),
    channels: ALL_CHANNELS, legacy: [], connections: true,
    execute: passTheNote,
  },
  {
    name: "set_meeting",
    description: D.set_meeting,
    parameters: params({
      about: str(), person,
      start: str("When it starts, with its UTC offset: 2026-12-24T15:00:00+09:00."),
      minutes: int("How long it lasts (30 when left out)."),
      cancel: bool(),
    }, ["about"]),
    channels: ALL_CHANNELS, legacy: [], connections: true,
    execute: setTheMeeting,
  },
  {
    name: "set_request",
    description: D.set_request,
    parameters: params({ request: str(), state: oneOf(["hiring", "asking", "open", "closed"]), company: str("With hiring: the company's name."), note: str() }, ["request", "state"]),
    channels: ALL_CHANNELS, legacy: [], connections: true,
    execute: setTheRequest,
  },
];
