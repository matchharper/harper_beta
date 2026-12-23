/**
 * What each side may see of a request, built once and used by both the files Harper reads
 * (requests/<name>/people.md, asks/<name>.md) and the screens' API. If the two ever showed different things,
 * Harper would tell a person something their screen contradicts.
 *
 * The asking side sees a person's name and profile only after that person said yes, and their contact only after
 * the two are connected. The asked side sees only SHARE.md, why they came to mind and what was exchanged; it learns
 * who is asking, beyond what SHARE.md says, only once connected.
 *
 * Someone who is not a member (guests.ts) may be on a request because the asking side gave their address: that side
 * then sees the name and address it gave from the start (`named` on the ask). Someone Harper found outside by itself
 * is unknown to the asking side until they say yes, like a member. What a guest says back crosses like anyone's.
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { readPersonCards, renderPersonCard, keptFromAskingSide, type PersonCard } from "./people";
import {
  FOUND_FILE, QUESTIONS_FILE, REQUEST_FILE, SHARE_FILE, askingSide, asksFor, loadRequests, openRequests, outsideName, personRef, requestFile, requestsAt,
  nextQuietLook, type OpenRequest, type RequestBundle,
} from "./requests";
import { hireOutreach, type Introduced, type Outreach } from "./deskDb";
import { roomsOf } from "./rooms";
import { knownToAsker, pairStage, toldItClosed, type PairLine, type PairState, type RequestState } from "./state";
import { TURN_DOWNS, type ConnectionStore, type Home, type TurnDown } from "./types";

export type PairStage = ReturnType<typeof pairStage>;

export type PersonView = {
  personId: string;
  ref: string;
  origin: "asked" | "raised";
  stage: PairStage;
  why: string;
  startedAt: string;
  lines: PairLine[];
  /** Present once they said yes, and from the start for someone who is not a member whom the asking side named itself. */
  card: PersonCard | null;
  /** The asking side gave this person's name or address itself. */
  named: boolean;
  /** When they said yes or raised a hand. */
  answeredAt: string | null;
  /** Their contact, once connected. */
  contact: string | null;
  /** The meeting that stands between the two, once connected. */
  meeting: PairState["meeting"];
  connectedAt: string | null;
  /** The day they were told the request was closed, when it has been opened again since. */
  toldClosedAt: string | null;
};

export type RequestView = {
  request: RequestState;
  /** The first line of REQUEST.md, or the folder name. */
  title: string;
  requestText: string | null;
  shareText: string | null;
  /** Harper looks for people for it: the person asked for it. False for a draft of Harper's they have not asked for. */
  started: boolean;
  /** When Harper next looks at it by itself if nothing happens before; null once closed or before it started. */
  nextLookAt: string | null;
  /**
   * For a full-time hire, what the asker's Harper knows of its own looking, which is done on the desks (hiringDesk.ts):
   * when SEARCH.md and QUESTIONS.md last changed (null while there is nothing in them), and how many people were written
   * to, when first and last, and how many wrote back (`false`: nobody yet, null: not known here), and whom it introduced
   * to them by mail, which is done on the desks too. Without the first two a reply about how it goes
   * described work nobody had done; without the last it told a founder that the looking was another system's and that
   * it could not say whether anyone had been written to (world runs, 2026-12-23).
   */
  back: { found: string | null; questions: string | null; written: Outreach | false | null; introduced: Introduced[] };
  people: PersonView[];
  counts: { asked: number; raised: number; yes: number; notNow: number; waiting: number; connected: number };
};

export type AskView = {
  request: Pick<RequestState, "id" | "reach" | "closedAt" | "closedWhy" | "closedUnanswered">;
  /** The name of the ask on the asked person's side: asks/<name>.md. */
  name: string;
  pair: PairState;
  stage: PairStage;
  shareText: string;
  /** What it said when this person last had it before them, when the asking side has changed it since; else null. */
  readBefore: string | null;
  toldClosedAt: string | null;
  /** Who is on the asking side, once connected. */
  other: { name: string | null; email: string | null } | null;
  /** The request reached other people too. Never who or how many. */
  others: boolean;
  /** When the asking side decided to meet someone else who said yes to it, if it did. Never who. */
  choseAnotherAt: string | null;
};

/** A file's title is its first line. A heading that only repeats the file's own name says nothing, so the next line is taken. */
/** A line without the marks Markdown puts around it: a heading, a list item, bold. */
export const bareLine = (line: string) => line.trim().replace(/^(#+|[-*+])\s+/, "").replace(/\*\*/g, "").trim();

const firstLine = (text: string | null | undefined) =>
  (text ?? "").split("\n").map(bareLine).find(line => line && !/^(REQUEST|SHARE)(\.md)?$/i.test(line)) ?? "";

async function fileBody(store: ConnectionStore, requestId: string, name: string) {
  const file = await store.readFile(requestFile(requestId, name));
  return file && file.body.trim() ? file.body : null;
}

async function requestView(admin: TalentAdminClient, store: ConnectionStore, bundle: RequestBundle): Promise<RequestView> {
  const { request } = bundle;
  const pairs = bundle.pairs.filter(pair => knownToAsker(request, pair));
  const [requestText, share, cards, found, questions, desk] = await Promise.all([
    fileBody(store, request.id, REQUEST_FILE),
    store.readFile(requestFile(request.id, SHARE_FILE)),
    readPersonCards(admin, store, pairs.map(pair => pair.personId)),
    request.hiring ? store.readFile(requestFile(request.id, FOUND_FILE)) : null,
    request.hiring ? store.readFile(requestFile(request.id, QUESTIONS_FILE)) : null,
    request.hiring && !request.closedAt ? hireOutreach(request.id) : null,
  ]);
  // Members hear of a hire from their own Harper and not by mail: being asked is being written to.
  const members = bundle.pairs.filter(pair => pair.origin === "asked");
  const asked = members.map(pair => pair.startedAt).sort();
  const mailed = desk ? desk.written : desk;
  const written = asked.length
    ? {
      first: [asked[0], ...(mailed ? [mailed.first] : [])].sort()[0], last: [asked[asked.length - 1], ...(mailed ? [mailed.last] : [])].sort().at(-1)!,
      people: asked.length + (mailed ? mailed.people : 0), answered: members.filter(pair => pair.answer !== null).length + (mailed ? mailed.answered : 0),
    }
    : mailed;
  const shareText = share?.body.trim() ? share.body : null;
  const cardOf = new Map(cards.map(card => [card.personId, card]));
  const people = pairs.map((pair): PersonView => {
    const stage = pairStage(pair, Boolean(request.closedAt));
    const read = cardOf.get(pair.personId) ?? null;
    // Someone outside Harper has no profile here: what the ask said of them stands in for it.
    const shown = read?.guest ? { ...read, headline: pair.about, link: pair.link || undefined, named: pair.named } : read;
    const card = pair.answer === "yes" || (read?.guest && pair.named) ? shown : null;
    return {
      personId: pair.personId,
      ref: personRef(pair.personId),
      origin: pair.origin,
      stage,
      why: pair.why,
      startedAt: pair.startedAt,
      lines: pair.lines,
      card,
      named: pair.named,
      answeredAt: pair.answer === "yes" ? pair.answeredAt ?? pair.startedAt : null,
      contact: stage === "connected" ? card?.email ?? null : null,
      meeting: pair.meeting,
      connectedAt: pair.connectedAt,
      toldClosedAt: toldItClosed(pair, request),
    };
  });
  const count = (test: (person: PersonView) => boolean) => people.filter(test).length;
  return {
    request,
    title: firstLine(requestText) || firstLine(shareText) || request.slug,
    requestText,
    shareText,
    started: request.lookingSince !== null,
    nextLookAt: nextQuietLook(bundle),
    back: { found: found?.body.trim() ? found.updatedAt : null, questions: questions?.body.trim() ? questions.updatedAt : null, written, introduced: desk ? desk.introduced : [] },
    people,
    counts: {
      asked: count(person => person.origin === "asked"),
      raised: count(person => person.origin === "raised"),
      yes: count(person => person.stage === "waiting_for_requester"),
      notNow: count(person => person.stage === "not_now"),
      waiting: count(person => person.stage === "waiting_for_them"),
      connected: count(person => person.stage === "connected"),
    },
  };
}

/** The requests of a person or a room, newest first, as the asking side sees them. */
export async function requestViews(admin: TalentAdminClient, store: ConnectionStore, home: Home): Promise<RequestView[]> {
  return Promise.all((await requestsAt(store, home)).map(bundle => requestView(admin, store, bundle)));
}

export async function requestViewById(admin: TalentAdminClient, store: ConnectionStore, requestId: string): Promise<RequestView | null> {
  const [bundle] = await loadRequests(store, [requestId]);
  return bundle ? requestView(admin, store, bundle) : null;
}

/** Whether the asking side changed SHARE.md after this person last had it before them. */
export const changedSince = (pair: Pick<PairState, "read">, shareText: string) => Boolean(pair.read.trim() && shareText.trim() && pair.read.trim() !== shareText.trim());

/** Other people's requests that reached this person, newest first, as the asked side sees them. */
export async function askViews(admin: TalentAdminClient, store: ConnectionStore, personId: string): Promise<AskView[]> {
  const asks = await asksFor(store, personId);
  // The person they are connected to is the one who decided to meet them: for a room's request that may be a member
  // other than the one who made it, and the one who made it may have left the room since.
  const theirs = (ask: { request: RequestState; pair: PairState }) => ask.pair.decidedBy ?? ask.request.madeBy;
  const makers = await readPersonCards(admin, store, asks.filter(ask => ask.pair.connectedAt).map(theirs));
  const makerOf = new Map(makers.map(card => [card.personId, card]));
  return Promise.all(asks.map(async ({ request, pair, others, choseAnotherAt }): Promise<AskView> => {
    const maker = pair.connectedAt ? makerOf.get(theirs({ request, pair })) : undefined;
    const shareText = (await fileBody(store, request.id, SHARE_FILE)) ?? "";
    return {
      request: { id: request.id, reach: request.reach, closedAt: request.closedAt, closedWhy: request.closedWhy, closedUnanswered: request.closedUnanswered },
      name: outsideName(request),
      pair,
      stage: pairStage(pair, Boolean(request.closedAt)),
      shareText,
      readBefore: changedSince(pair, shareText) ? pair.read : null,
      toldClosedAt: toldItClosed(pair, request),
      other: maker ? { name: maker.name, email: maker.email } : null,
      others,
      choseAnotherAt,
    };
  }));
}

/**
 * The open requests this person may see and raise a hand on, newest first: not their own or their rooms', not ones
 * that already reached them, and not ones whose asking side works where they work (raising a hand would give
 * their name to their own employer before they knew who was asking).
 */
export async function openViews(admin: TalentAdminClient, store: ConnectionStore, personId: string): Promise<OpenRequest[]> {
  const [all, own, rooms, reached] = await Promise.all([
    openRequests(store),
    requestsAt(store, { kind: "person", id: personId }),
    roomsOf(store, personId),
    asksFor(store, personId),
  ]);
  if (!all.length) return [];
  const roomRequests = (await Promise.all(rooms.map(room => requestsAt(store, { kind: "room", id: room.id })))).flat();
  const hidden = new Set([...own, ...roomRequests].map(bundle => bundle.request.id).concat(reached.map(ask => ask.request.id)));
  const candidates = all.filter(open => !hidden.has(open.requestId));
  const bundles = new Map((await loadRequests(store, candidates.map(open => open.requestId))).map(bundle => [bundle.request.id, bundle.request]));
  const visible = await Promise.all(candidates.map(async open => {
    const request = bundles.get(open.requestId);
    if (!request || request.closedAt || request.reach !== "open") return null;
    return await keptFromAskingSide(admin, store, personId, await askingSide(store, request)) ? null : open;
  }));
  return visible.flatMap(open => (open ? [open] : []));
}

// --- as text -------------------------------------------------------------------

type Clock = (value: string) => string;

/** One line of what crossed, in the words of the side reading it. */
function exchangeLine(line: PairLine, side: "requester" | "person", clock: Clock) {
  const quote = line.text ? `: ${line.text}` : "";
  const asking = side === "requester";
  switch (line.kind) {
    case "asked":
      // Why they came to mind describes them: it is shown with their name, once they said yes.
      return asking
        ? `- ${clock(line.at)} · You asked them.`
        : `- ${clock(line.at)} · The request reached you for this person.`;
    case "raised":
      return `- ${clock(line.at)} · ${asking ? "They raised a hand on the open request" : "This person raised a hand"}${quote}`;
    case "answered":
      if (line.kept) return asking ? `- ${clock(line.at)} · Their answer: not now` : `- ${clock(line.at)} · You answered not now for this person. Your reason, which only this side sees${quote || ": (nothing written)"}`;
      return `- ${clock(line.at)} · ${asking ? "Their answer" : "The answer given for this person"}: ${line.value === "yes" ? "yes" : "not now"}${line.text ? ` — ${line.text}` : ""}${line.reason && !asking ? ` Their reason, one tap on their page, which only this side sees: ${TURN_DOWNS[line.reason]}.` : ""}`;
    case "decided":
      return `- ${clock(line.at)} · ${asking ? "Your side decided" : "The asking side decided"} ${line.value === "meet" ? "to meet" : "not to go ahead"}${line.text ? ` — ${line.text}` : ""}`;
    case "connected":
      return `- ${clock(line.at)} · Connected: each side now has the other's name and contact.`;
    case "introduced":
      return `- ${clock(line.at)} · Harper introduced the two in one mail sent to both, so a reply to it reaches the other person. The mail:\n${line.text.split("\n").map(row => `  > ${row}`).join("\n")}`;
    case "meeting_set":
      return `- ${clock(line.at)} · ${line.from === "requester" ? (asking ? "Your side" : "The asking side") : asking ? "Their side" : "This person's side"} set the meeting${line.meeting ? `: ${meetingText(line.meeting, clock)}` : ""}. Both were sent a calendar invitation with the link.`;
    case "meeting_cancelled":
      return `- ${clock(line.at)} · ${line.from === "requester" ? (asking ? "Your side" : "The asking side") : asking ? "Their side" : "This person's side"} called the meeting off. Both were sent the cancellation.`;
    default:
      return `- ${clock(line.at)} · ${line.from === "requester" ? (asking ? "Your side" : "The asking side") : asking ? "They" : "This person's side"} passed on${quote}`;
  }
}

/** A meeting's time in the reader's time zone, its exact start for set_meeting, and its link. */
const meetingText = (meeting: { start: string; end: string; link: string }, clock: Clock) =>
  `${clock(meeting.start)} to ${clock(meeting.end)} (starts ${meeting.start}), ${meeting.link}`;

/** Where two connected people stand on meeting, for both sides' files. */
function meetingStanding(pair: Pick<PairState, "connectedAt" | "meeting" | "personId">, clock: Clock, now: Date) {
  if (!pair.connectedAt) return "";
  if (!pair.meeting) return "Meeting: none is set.";
  return `Meeting: ${meetingText(pair.meeting, clock)}. ${Date.parse(pair.meeting.end) <= now.getTime() ? "Its time has passed." : "It is ahead."} ${invitationWent(pair.meeting.mailed, pair.personId)}`;
}

/** Whom the calendar invitation was mailed to, in words both sides' files can carry. */
export function invitationWent(mailed: readonly string[], askedPersonId: string) {
  const asked = mailed.includes(askedPersonId);
  const asker = mailed.some(id => id !== askedPersonId);
  return asked && asker ? "The calendar invitation went to both by mail."
    : asked ? "The calendar invitation went by mail to the person asked only; the asking side has the time and link only from Harper."
      : asker ? "The calendar invitation went by mail to the asking side only; the person asked has the time and link only from Harper."
        : "No calendar invitation was mailed (test accounts, or a place mail is not sent from), so each has the time and link only from Harper.";
}

const STAGE_TEXT: Record<PairStage, string> = {
  waiting_for_them: "asked; no answer yet",
  not_now: "not now",
  waiting_for_requester: "said yes; waiting for the asking side's decision",
  passed: "the asking side decided not to go ahead",
  connected: "connected",
  closed: "the request was closed before an answer",
  closed_after_yes: "said yes, and the request was closed before the asking side decided",
};

/**
 * What those who turned it down said was wrong, together and without anyone's name, once ASKED_SHOWN_FROM people did:
 * it tells the asking side what to change. Fewer, and it would point to someone.
 */
export function turnedDownFor(people: readonly { lines: readonly PairLine[] }[], declined: number): string {
  if (declined < ASKED_SHOWN_FROM) return "";
  const count = new Map<TurnDown, number>();
  for (const { lines } of people) {
    const last = [...lines].reverse().find(line => line.kind === "answered");
    if (last?.value === "no" && last.reason) count.set(last.reason, (count.get(last.reason) ?? 0) + 1);
  }
  const said = [...count].sort((a, b) => b[1] - a[1]).filter(([reason]) => reason !== "stop").map(([reason, times]) => `${TURN_DOWNS[reason]} (${times})`);
  return said.length ? `What people who answered not now gave as the reason, together: ${said.join("; ")}.` : "";
}

/** What keeps Harper from asking people for it ("" when nothing does). */
const textStanding = (view: RequestView) => view.request.closedAt ? "" : !view.shareText ? "SHARE.md not written yet" : "";

/** requests/<name>/people.md */
export function renderPeopleFile(view: RequestView, path: string, clock: Clock, now: Date = new Date()): string {
  const { counts, people, request } = view;
  const exchanged = (person: PersonView, indent = "") => person.lines.map(line => `${indent}${exchangeLine(line, "requester", clock)}`);
  /** Someone who said yes: their name and profile, and their contact once connected. */
  const known = (person: PersonView) => [
    person.card ? renderPersonCard(person.card, person.stage === "connected" ? "contact" : "name") : `### ${person.ref}\n(Their profile could not be read.)`,
    `Where it stands: ${STAGE_TEXT[person.stage]}.${person.toldClosedAt ? ` On ${clock(person.toldClosedAt)} they were told that this request was closed; nothing has told them that it is open again.` : ""}`,
    meetingStanding(person, clock, now),
    person.origin === "asked" && person.why ? `What they were told about why you thought of them: ${person.why}` : "",
    "What was exchanged:",
    ...exchanged(person),
  ].filter(Boolean).join("\n");
  /** Someone who has not said yes: no name, nothing that identifies them. Someone who is not a member is here by the address your side gave. */
  const unnamed = (person: PersonView) => [
    `- ${person.ref}${person.card?.guest ? ` · ${[person.card.name, person.card.email].filter(Boolean).join(" · ")} · not a member, written to by mail at the address your side gave` : ""} · ${STAGE_TEXT[person.stage]} · since ${clock(person.startedAt)}`,
    ...exchanged(person, "  "),
  ].join("\n");
  const section = (title: string, list: PersonView[], render: (person: PersonView) => string, gap: string) =>
    list.length ? `## ${title}\n\n${list.map(render).join(gap)}` : "";
  const at = (stage: PairStage, origin?: PersonView["origin"]) => people.filter(person => person.stage === stage && (!origin || person.origin === origin));
  return `${[
    `# People for ${path.replace(/people\.md$/, "")}`,
    [
      request.hiring ? `A full-time hire. Here are the people you brought to them who can be decided on here: waiting for your side's decision ${counts.yes}, connected ${counts.connected}. Whom else you have written to, and how many, stays with you until one of them says they would talk.${view.back.found ? "" : " You have given them nothing to read yet."}`
      : counts.asked && counts.asked < ASKED_SHOWN_FROM
        ? `Asked fewer than ${ASKED_SHOWN_FROM} people, so your side is told that people were asked and not how many. Raised a hand ${counts.raised}. Waiting for your side's decision ${counts.yes}, connected ${counts.connected}.`
        : `Asked ${counts.asked}, raised a hand ${counts.raised}. Waiting for your side's decision ${counts.yes}, connected ${counts.connected}, no answer yet ${counts.waiting}, not now ${counts.notNow}.`,
      request.reach === "open" ? "Open: anyone on Harper can see SHARE.md and raise a hand." : "Only the people asked know of this request.",
      textStanding(view) ? `Nobody ${request.hiring ? "new is written to" : "can be asked"} with it now: ${textStanding(view)}.` : "",
      request.hiring ? "" : turnedDownFor(people, counts.notNow),
      request.closedAt ? `Closed ${clock(request.closedAt)}${request.closedWhy ? `: ${request.closedWhy}` : ""}.` : "",
    ].filter(Boolean).join(" "),
    "A person has a name here only after they said yes, and a contact only after the two sides are connected. Until then nothing that could identify them is known to this side. They, for their part, know of this side what SHARE.md tells; when your side decides to meet, each gets the other's name and email address.",
    section("Said yes after you asked them — your side decides", at("waiting_for_requester", "asked"), known, "\n\n"),
    section("Raised a hand themselves — your side decides", at("waiting_for_requester", "raised"), known, "\n\n"),
    section("Connected", at("connected"), known, "\n\n"),
    section("Asked, no answer yet", at("waiting_for_them"), unnamed, "\n"),
    section("Not now", [...at("not_now"), ...at("closed")], unnamed, "\n"),
    section("Your side decided not to go ahead", at("passed"), known, "\n\n"),
    section("Said yes before the request was closed", at("closed_after_yes"), known, "\n\n"),
  ].filter(Boolean).join("\n\n")}\n`;
}

/** asks/<name>.md */
export function renderAskFile(view: AskView, clock: Clock, now: Date = new Date()): string {
  const { pair, stage } = view;
  const standing = stage === "not_now" && pair.answeredBy === "harper"
    ? "you answered not now for this person without bringing it to them"
    : stage === "waiting_for_them" ? "no answer has been given for this person yet" : STAGE_TEXT[stage];
  // While this person has no decision of their own, a choice of someone else is the most that is known about their chances.
  const another = view.choseAnotherAt && (stage === "waiting_for_requester" || stage === "waiting_for_them")
    ? ` On ${clock(view.choseAnotherAt)} the asking side decided to meet another person who said yes to this request. ${stage === "waiting_for_requester" ? "It has not said whether it will meet this person as well" : "It has not closed the request"}.`
    : "";
  // What the asking side has of this person, as a fact of the file: asked days later what was shared, Harper answers
  // from here, and with nothing here it told someone whose name and profile had gone that nothing had (2026-12-23).
  const has = stage === "connected" ? " Each side has the other's name and contact."
    : stage === "waiting_for_requester" || stage === "closed_after_yes"
      ? ` The asking side has had this person's name and profile, not their contact, since they said yes${pair.answeredAt ? ` on ${clock(pair.answeredAt)}` : ""}.`
      : stage === "passed" && pair.answer === "yes" ? " The asking side saw this person's name and profile, not their contact, while it decided."
        : stage === "waiting_for_them" ? " The person who asked has not been shown who this person is."
          : "";
  return `${[
    `# asks/${view.name}.md`,
    `Where it stands: ${standing}.${has}${another}${view.toldClosedAt ? ` The asking side closed it on ${clock(view.toldClosedAt)}, as this person was told, and has opened it again since.` : ""}${view.request.closedWhy ? ` The asking side's reason for closing it: ${view.request.closedWhy}` : ""}${view.request.closedAt && view.request.closedUnanswered ? " It was closed because the asking side did not answer when the decision was brought to it; why it did not answer is not on record." : ""}`,
    view.request.reach === "open" ? "This request is open to anyone on Harper."
      : view.others ? "This request was brought to this person and to other people chosen for it; nobody else sees it. The asking side decides whom to meet among those who say yes, so a yes may be answered with a decision not to go ahead."
        : "This request was brought to this person specifically; other people do not see it.",
    "## What the asking side lets you tell this person",
    view.shareText.trim() || "(The asking side's text is no longer available.)",
    view.readBefore ? `## What it said before\nThe asking side changed the text above after ${pair.answer === "yes" ? "this person said yes" : "it reached this person"}. Until then it read:\n\n${view.readBefore.trim()}` : "",
    pair.more ? `## What else you may tell them when they ask\n${pair.more}` : "",
    pair.origin === "asked" ? `## Why they came to mind (worded for this person)\n${pair.why || "(nothing written)"}` : "",
    "## What was exchanged",
    pair.lines.map(line => exchangeLine(line, "person", clock)).join("\n"),
    view.other ? `## The other side\n${[view.other.name, view.other.email].filter(Boolean).join(" · ") || "(no contact on record)"}` : "",
    pair.connectedAt ? `## Meeting\n${meetingStanding(pair, clock, now).replace(/^Meeting: /, "").replace(/^none is set\.$/, "None is set.")}` : "",
  ].filter(Boolean).join("\n\n")}\n`;
}

/**
 * Below this many people asked, a number lets the asking side work out who has not answered. The page gets no number
 * then (screens.ts), and the lines Harper's messages are made from say it without one (a number it reads, it repeats).
 */
export const ASKED_SHOWN_FROM = 3;

/**
 * Where the asker's Harper stands with a hire, as its own work: how many people it wrote to and when, how many wrote
 * back, what it gave the company to read and what it still needs from them. With only "since <day>" here, a founder who
 * asked how many people had been written to was told three different things in a day, none of them a number (world
 * `hiring`, 2026-12-23): Harper answers a direct question from what this line says, and unasked it keeps the numbers to
 * itself (skills/hiring, "What they hear from you").
 */
function hireStanding(view: RequestView, day: Clock, minute: Clock) {
  const { found, questions, written, introduced } = view.back;
  const wrote = !written ? "you have not written to anyone for it yet"
    : written.people === 1 ? `you have written to one person for it, on ${minute(written.first)}; ${written.answered ? "they wrote back" : "they have not written back yet"}`
      : `you have written to ${written.people} people for it, the first on ${minute(written.first)} and the last on ${minute(written.last)}; ${written.answered ? `${written.answered} of them wrote back` : "none of them has written back yet"}`;
  return [
    written === null ? "" : wrote,
    !view.counts.yes && !view.counts.connected && !introduced.length ? "nobody has said they would talk so far" : "",
    ...introduced.map(intro => `you introduced ${intro.name} and them to each other on ${minute(intro.at)}, in one mail both received${intro.meeting ? `, with a video talk set for ${minute(intro.meeting.at)} (${intro.meeting.minutes} minutes) on Google Meet at ${intro.meeting.link}; that mail carries the calendar invitation for it` : ", with no time to talk set in it"}`),
    found ? `what you gave them to read is in SEARCH.md, last changed ${day(found)}` : "you have given them nothing to read yet",
    questions ? `what you still need from them is in QUESTIONS.md, last changed ${day(questions)}` : "",
  ].filter(Boolean).join(", ");
}

/** One line for an index: a request as the asking side sees it. */
export function requestIndexLine(view: RequestView, path: string, day: Clock, minute: Clock = day) {
  const { counts, request } = view;
  const state = request.closedAt ? `closed ${day(request.closedAt)}`
    : [request.hiring ? `a full-time hire for ${request.hiring.company}, being looked for since ${day(request.hiring.since)}` : "", request.reach === "open" ? "open to anyone" : request.hiring ? "" : request.lookingSince === null ? "a draft of yours they have not asked for" : "shown only to people you ask", textStanding(view)].filter(Boolean).join(", ");
  const numbers = [
    request.hiring && !request.closedAt ? hireStanding(view, day, minute) : "",
    counts.yes ? `${counts.yes} waiting for a decision` : "",
    counts.connected ? `${counts.connected} connected` : "",
    counts.waiting ? counts.asked < ASKED_SHOWN_FROM ? "no answer yet from the people asked" : `${counts.waiting} not answered` : "",
    !counts.asked && !counts.raised && !request.hiring ? "you have asked nobody for it yet" : "",
  ].filter(Boolean).join(", ");
  return `- ${path} · ${state} · made ${day(request.madeAt)}, last moved ${day(request.movedAt)} · ${view.title}${numbers ? ` · ${numbers}` : ""}`;
}

/** One line for an index: an ask as the asked side sees it. */
export function askIndexLine(view: AskView, day: Clock) {
  return `- asks/${view.name}.md · ${STAGE_TEXT[view.stage]} · since ${day(view.pair.startedAt)} · ${firstLine(view.shareText).slice(0, 120)}${view.readBefore ? " · its text changed since this person had it" : ""}`;
}
