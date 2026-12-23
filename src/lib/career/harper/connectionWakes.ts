/**
 * Wakes another person's Harper after something crossed between two people (src/lib/connections).
 *
 * A wake becomes one background run for the woken person (`opportunity_discovery_run`, trigger career_connection):
 * the same kind of run as Harper's other runs without the person, so it can email them, hold something for later
 * or decide that nothing needs saying. The run carries the mark of the machine that made it, so a run made from a
 * developer's machine is that machine's to finish (background/server.ts recovery).
 *
 * Answers and raised hands on one request can come minutes apart, and each would be a mail of its own. The first
 * starts a run at once; what follows within a few hours is gathered and brought together by one run (GATHERED).
 * A run also takes with it what was gathered by the time it starts (joinGathered), since it reads all of it anyway.
 *
 * One wake is the person's own: once they asked for a request, their Harper looks for people and asks
 * them in a run apart from that conversation (`request_started`, requests.ts startLooking).
 *
 * One more is the person's own: a reason they tapped when turning a request down (`turned_down`) has their Harper set
 * down what it says about the next ones.
 *
 * Four things here are not started by a person's act:
 * - What nobody is waiting to hear (someone else's request, `ask_received`; a person who may fit now,
 *   `person_available`) waits for the woken person's contact hours, the hours Harper's default run keeps
 *   (schedules/contactHours.ts). It is held as a file and started by the scan.
 * - A living request on which nothing happened for days wakes its asking side (`request_quiet`): silence is an
 *   event too, found by the scan.
 * - What happens after a yes and after two people are connected goes on out of sight: a yes nobody decides on, two
 *   people who have each other's address and no meeting. Some days later each side's Harper is woken once to look
 *   after it (`still_waiting`, `after_connection`; requests.ts neglectedPairs), also by the scan.
 * - A meeting that is set wakes both sides a day before it starts and 30 minutes after it ends (`before_meeting`,
 *   `after_meeting`; meetings.ts), found by the scan every time it runs, since those are counted in minutes.
 * Two people who both said yes are connected, and the asked person's Harper is woken with that (`connected`). Harper
 * sends nothing to the two by itself: what follows is each one's Harper's work (skills/people-request, skills/asks).
 * Someone who is not a member has no conversation to run in: their Harper runs on their mail thread (guestTurn.ts).
 * A full-time hire is worked by a desk of the headhunter harness (src/lib/connections/hiringDesk.ts). News about its people
 * goes to that desk first, and the asker hears of someone when the desk recommends them (hireNews). The scan also takes
 * what the desks left for the askers' Harpers and brings the desks up to date.
 * The scan is `tickConnections`, run with Career's other periodic scans (src/app/api/internal/career-agent).
 */
import type { TalentAdminClient } from "@/lib/talentOnboarding/admin";
import { guestById } from "@/lib/connections/guests";
import { AFTER_MEETING_MINUTES, dueMeetingWakes, noticeMeetingWake, readerOf } from "@/lib/connections/meetings";
import { findRequestsForPerson, readPersonCards, unansweredBefore } from "@/lib/connections/people";
import { FOUND_FILE, LOOKING_FILE, QUESTIONS_FILE, livingRequestIds, loadRequest, loadRequests, markWeighed, choseSomeoneElse, neglectedPairs, noticeNeglect, noticeQuiet, outsideName, personRef, quietRequests, quietWaitDays, requestFile, roomMembers, waitingForDecision, waitingOn, SHARE_FILE, type RequestBundle, type Wake } from "@/lib/connections/requests";
import { loadRoom } from "@/lib/connections/rooms";
import { connectionStore } from "@/lib/connections/store";
import { hiringRequestIds, keepDeskInStep, takeFromDesks } from "@/lib/connections/hiringDesk";
import { knownToAsker, tookBack, type PairState } from "@/lib/connections/state";
import { ASKED_SHOWN_FROM, invitationWent, turnedDownFor } from "@/lib/connections/views";
import { CONNECTION_RUN_TRIGGER, CONNECTIONS_AVAILABLE, StoreConflict, TURN_DOWNS, type ConnectionRunPayload, type ConnectionStore } from "@/lib/connections/types";
import type { CareerAgentReplyJob } from "@/lib/career/agentReplyQueue";
import { formatEventTime } from "@/lib/career/events/render";
import { inContactHours } from "@/lib/career/schedules/contactHours";

export type WakeDelivery = (admin: TalentAdminClient, wake: Wake, payload: ConnectionRunPayload) => Promise<void>;

/**
 * Tests and evaluation runs take the wakes instead of starting runs. Kept on globalThis like the store override.
 * `holds`: wakes still wait for contact hours and are gathered, as in production; without it each is handed over at once.
 */
const OVERRIDE = Symbol.for("harper.connections.wakeDelivery");
type Override = { deliver: WakeDelivery; holds: boolean };
const taken = globalThis as unknown as Record<symbol, Override | null | undefined>;
export function setWakeDelivery(deliver: WakeDelivery | null, options: { holds?: boolean } = {}) {
  taken[OVERRIDE] = deliver ? { deliver, holds: Boolean(options.holds) } : null;
}
const starter = (): WakeDelivery => taken[OVERRIDE]?.deliver ?? startRun;

/** What a decision to meet does, said where the asker is told of a yes: until then the other side may not know who is asking. */
const MEETING_GIVES = "When the person who asked decides to meet, each of the two gets the other's name and email address.";

const ASKED_SIDE: ReadonlySet<Wake["kind"]> = new Set(["ask_received", "decision_received", "request_closed", "turned_down", "still_waiting"]);

/** What is on record of two connected people some days on, and what is not: the same for both sides. */
function sinceConnected(pair: { connectedAt: string | null; lines: readonly { at: string; kind: string }[] }) {
  const on = pair.connectedAt;
  if (!on) return "";
  const notes = pair.lines.filter(line => line.kind === "note" && line.at > on).length;
  return `were connected on ${on.slice(0, 10)}. No meeting is set, and ${notes ? `${notes === 1 ? "one note was" : `${notes} notes were`} passed between the two sides since` : "nothing was passed between the two sides since"}. Each has the other's address, so they may have written to each other directly; that would not be on record.`;
}

const MEETING_KINDS: ReadonlySet<Wake["kind"]> = new Set(["meeting_set", "meeting_cancelled", "before_meeting", "after_meeting"]);

/** What a wake about a meeting says, for either side. `place` is the file or folder, `withWhom` the other person as this side may name them. */
function meetingNews(kind: Wake["kind"], pair: { personId: string; meeting: { start: string; end: string; link: string; setAt: string; mailed: string[] } | null; lines: readonly { at: string; kind: string; from: string; meeting?: { start: string; end: string } }[] }, place: string, withWhom: string, zone: string, now: Date, bySide: string): [string, string[]] | null {
  const when = (meeting: { start: string; end: string }) => `${formatEventTime(meeting.start, zone)} to ${formatEventTime(meeting.end, zone).slice(11)} ${zone} (starts ${meeting.start})`;
  const { meeting } = pair;
  if (kind === "meeting_cancelled") {
    const last = [...pair.lines].reverse().find(line => line.kind === "meeting_set")?.meeting;
    return [`${bySide} called off the meeting with ${withWhom}.`, [`${place}: the meeting${last ? ` that was set for ${when(last)}` : ""} is called off, and the cancellation went by mail to whoever had the invitation. The two stay connected, and no other time is set.`]];
  }
  if (!meeting) return null;
  if (kind === "meeting_set") {
    const moved = pair.lines.filter(line => line.kind === "meeting_set").length > 1;
    return [`${bySide} ${moved ? "moved" : "set"} the meeting with ${withWhom}.`, [`${place}: the meeting is ${moved ? "now " : ""}set for ${when(meeting)}, on Google Meet at ${meeting.link}${moved ? " (the same link as before)" : ""}. ${invitationWent(meeting.mailed, pair.personId)}`]];
  }
  if (kind === "before_meeting") {
    const hours = Math.max(1, Math.round((Date.parse(meeting.start) - now.getTime()) / 3_600_000));
    return [`This person's meeting with ${withWhom} starts in about ${hours} ${hours === 1 ? "hour" : "hours"}.`, [`${place}: the meeting is set for ${when(meeting)}, on Google Meet at ${meeting.link}. It was set on ${formatEventTime(meeting.setAt, zone).slice(0, 10)}. ${invitationWent(meeting.mailed, pair.personId)} Nothing else wakes you before it. You are woken again ${AFTER_MEETING_MINUTES} minutes after it ends, and the other one's Harper is woken at the same times.`]];
  }
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(meeting.end)) / 60_000));
  return [`This person's meeting with ${withWhom} was to end ${minutes} minutes ago.`, [`${place}: the meeting was set for ${when(meeting)}, on Google Meet. Nobody from Harper was in it, so whether it took place and how it went is not on record. The other one's Harper is woken now too. Nothing else wakes you for this meeting.`]];
}

/** The request's folder as the woken person sees it, when they are on its asking side; and its room, if it has one. */
async function folderFor(store: ConnectionStore, home: { kind: "person" | "room"; id: string }, slug: string) {
  if (home.kind === "person") return { folder: `requests/${slug}/`, room: undefined };
  const room = await loadRoom(store, home.id);
  return { folder: `rooms/${room?.slug ?? home.id}/requests/${slug}/`, room: room ? { id: room.id, slug: room.slug, name: room.name } : undefined };
}

/** The event text for one wake: what happened, in terms of the woken person's own files. */
export async function describeWake(admin: TalentAdminClient, store: ConnectionStore, wake: Wake, now: Date = new Date()): Promise<ConnectionRunPayload | null> {
  const bundle = await loadRequest(store, wake.requestId);
  if (!bundle) return null;
  const { request, pairs } = bundle;
  const base = { kind: wake.kind, requestId: request.id };
  // The woken person is the asked one, or the other side of a connection or a note.
  const asked = ASKED_SIDE.has(wake.kind) || ((wake.kind === "connected" || wake.kind === "note_received" || wake.kind === "after_connection" || MEETING_KINDS.has(wake.kind)) && pairs.some(pair => pair.personId === wake.personId));
  if (asked) {
    const pair = pairs.find(item => item.personId === wake.personId);
    if (!pair) return null;
    const file = `asks/${outsideName(request)}.md`;
    const lastNote = [...pair.lines].reverse().find(line => line.kind === "note" && line.from === "requester");
    if (wake.kind === "turned_down") {
      const reason = [...pair.lines].reverse().find(line => line.kind === "answered")?.reason;
      if (!reason) return null;
      return {
        ...base, side: "ask", theirWord: true, refs: [file, "MATCHING.md"],
        summary: "This person turned a request down on their page and tapped why.",
        facts: [
          `${file}: they answered not now, because ${TURN_DOWNS[reason]}. It is their answer to this request; what it says about the next ones is for you to set down where the next ones are weighed.`,
          "They have the page's word that it was passed on. This run is for your files alone: it sends no email or chat message, and your final text stays private as its conclusion.",
        ],
      };
    }
    const [asker] = pair.connectedAt ? await readPersonCards(admin, store, [pair.decidedBy ?? request.madeBy]) : [];
    const askerName = asker?.name ?? "the person who asked";
    if (MEETING_KINDS.has(wake.kind)) {
      const news = meetingNews(wake.kind, pair, file, askerName, (await readerOf(admin, store, wake.personId)).timeZone, now, "The asking side");
      return news ? { ...base, side: "ask", summary: news[0], facts: news[1], refs: [file] } : null;
    }
    // How the ones before it went is theirs to weigh: nobody is kept from being asked for having left requests unanswered.
    const before = wake.kind === "ask_received" ? await unansweredBefore(store, wake.personId) : null;
    const text: Record<string, [string, string[]]> = {
      ask_received: [
        "A request from someone else reached this person.",
        [
          `${file} is new: what the asking side lets you tell them, and why they came to mind. They have not been told about it.`,
          ...(before ? [before.count === 1
            ? `The request that was put in front of them before this one, on ${before.latest.slice(0, 10)}, has no answer from them.`
            : `The last ${before.count} requests that were put in front of them before this one, from ${before.since.slice(0, 10)} to ${before.latest.slice(0, 10)}, have no answer from them.`] : []),
        ],
      ],
      decision_received: [
        "The asking side of a request this person said yes to decided not to go ahead.",
        [`${file}: they said yes and have been waiting to hear. The asking side decided not to go ahead with them.`],
      ],
      connected: [
        "The asking side of a request this person said yes to decided to meet them.",
        [`${file}: the two are connected. The file now shows the other side's name and contact, and they have this person's. That is all that has happened: no meeting is set, and nothing has been sent to either of them about it.`],
      ],
      still_waiting: [
        "This person said yes to a request some days ago and has heard nothing since.",
        [`${file}: they said yes on ${(pair.answeredAt ?? pair.startedAt).slice(0, 10)}, and the asking side has the name and profile but has not decided about them. ${stillWaitingWhy(bundle, pair)} When it decides, or stops looking, this person hears at once. Until then their yes is theirs to take back. Nothing else wakes you for this while they wait.`],
      ],
      after_connection: [
        "This person was connected with someone some days ago, and no meeting is set.",
        [`${file}: this person and ${askerName} ${sinceConnected(pair)} The other one is asked the same in their own conversation with you, and nothing else wakes you for this.`],
      ],
      request_closed: [
        "A request this person said yes to was closed.",
        [`${file}: they said yes and were waiting to hear. ${request.closedUnanswered
          ? `The asking side did not answer when the decision was brought to it, more than once, so the request was closed without one. Nothing was decided about this person, and why the asking side went quiet is not on record${request.closedWhy ? `. What came with it: ${request.closedWhy}` : ""}`
          : `The asking side closed the request${request.closedWhy ? `: ${request.closedWhy}` : " without a reason given"}`}.`],
      ],
      note_received: [
        "The asking side of a request passed on a note for this person.",
        [`${file}: ${lastNote?.text ? `"${lastNote.text}"` : "the note is in the file"}.`],
      ],
    };
    const [summary, facts] = text[wake.kind] ?? ["Something changed on a request that reached this person.", [`${file} has it.`]];
    return { ...base, side: "ask", summary, facts, refs: [file] };
  }
  const { folder, room } = await folderFor(store, request.home, request.slug);
  const people = `${folder}people.md`;
  const other = wake.otherId ? pairs.find(pair => pair.personId === wake.otherId) : undefined;
  const [card] = other && (other.answer === "yes" || tookBack(other)) ? await readPersonCards(admin, store, [other.personId]) : [];
  const who = other ? (card?.name ? `${card.name} (${personRef(other.personId)})` : personRef(other.personId)) : "";
  const waiting = pairs.filter(pair => pair.answer === "yes" && !pair.decision && !pair.connectedAt).length;
  const lastNote = other ? [...other.lines].reverse().find(line => line.kind === "note" && line.from === "person") : undefined;
  if (MEETING_KINDS.has(wake.kind)) {
    const news = other ? meetingNews(wake.kind, other, people, who, (await readerOf(admin, store, wake.personId)).timeZone, now, "The other side") : null;
    return news ? { ...base, side: "request", ...(request.hiring ? { hiring: true as const } : {}), summary: news[0], facts: news[1], refs: [folder], ...(room ? { room } : {}) } : null;
  }
  const text: Record<string, [string, string[]]> = {
    answer_received: other?.answer === "yes"
      ? ["Someone you asked for this person's request said yes.", [`${folder}: ${who} said yes. ${people} now has their name and profile; the person who asked has not been told yet. ${MEETING_GIVES}`]]
      : ["The people you asked for this person's request have all answered, the last one not now.", [`${folder}: nobody asked is still to answer. ${waiting ? `${waiting} said yes and wait for a decision.` : pairs.some(pair => pair.answer === "yes") ? "Everyone who said yes has had this person's decision." : "Nobody has said yes so far."}`]],
    answer_withdrawn: [
      "Someone who had said yes to this person's request took it back.",
      [`${folder}: ${who} had said yes and now says not now. ${people} no longer shows their name and profile.${waiting ? ` ${waiting} other${waiting === 1 ? "" : "s"} said yes and wait${waiting === 1 ? "s" : ""} for a decision.` : ""}`],
    ],
    hand_raised: [
      "Someone raised a hand on this person's open request.",
      [`${folder} is open to anyone${who ? `, and ${who} raised a hand` : ""}. ${waiting} now ${waiting === 1 ? "waits" : "wait"} for a decision; ${people} lists the people you asked and the people who raised a hand apart, with their names and profiles. ${MEETING_GIVES}`],
    ],
    connected: [
      "Another member of the room decided to meet someone on a request this person made.",
      [`${folder}: ${who} and the room are connected. ${people} has their contact. No meeting is set, and nothing has been sent to either of them about it.`],
    ],
    note_received: [
      "The other side of this person's request passed on a note.",
      [`${folder}: ${who} — ${lastNote?.text ? `"${lastNote.text}"` : `the note is in ${people}`}.`],
    ],
    found_more: request.hiring ? [
      `There is something new for this person's hire at ${request.hiring.company}.`,
      [
        await foundForMessage(store, request.id, folder),
        `What they make of the people in it is what the looking goes on from, in their own words: what they say goes in ${folder}REQUEST.md, and it is passed on with it. Someone who is also in ${people} is decided on with answer_person; meeting anyone else follows from what they say.`,
        ...await questionsText(store, request.id, folder),
      ],
    ] : [
      "You found more for this person's request.",
      [`${folder}SEARCH.md has it, written for them to read.${await newInFound(store, request.id)} What it says of who was or was not written to is about the people in it alone; whom you asked is in ${people}. Bring them what needs their eyes or their decision. What they say about anyone in it, and anything they add, goes in ${folder}REQUEST.md: the looking goes on from there.`],
    ],
    needs_answer: [
      `Something is needed from this person for their hire at ${request.hiring?.company ?? "their company"}, and the looking is held up by it.`,
      [`${folder}QUESTIONS.md changed.`, ...await questionsText(store, request.id, folder)],
    ],
    after_connection: [
      "This person was connected with someone for their request some days ago, and no meeting is set.",
      [`${folder}: this person and ${who} ${other ? sinceConnected(other) : ""} The other one is asked the same in their own conversation with you, and nothing else wakes you for this.`],
    ],
    request_quiet: request.hiring ? await quietHire(store, bundle, folder, people, now) : quietText(bundle, folder, people, (await store.readFile(requestFile(request.id, SHARE_FILE)))?.revision ?? null, now),
    request_started: [
      "This person asked for this request: look for people now and ask them.",
      [`${folder}: SHARE.md is what the people you ask are told${request.reach === "open" ? ", and anyone on Harper can now see it and raise a hand" : ""}. ${pairs.some(pair => pair.origin === "asked") ? `${people} has who was asked before now.` : "Nobody has been asked yet."} They were told that you look for people and ask them, and that they hear when someone says yes, so they take it that people are being asked. Whom you ask and how many stays with you. If this run ends with nobody out to answer, what they take for granted is not so, and they hear how it stands from you before the run ends (people-search).`],
    ],
    person_available: [
      "Someone who was not a fit before may fit this person's request now.",
      [`${folder}: since you last looked for people, someone joined or what someone welcomes changed, and they are now about as close to this request as the people you asked. find_people on this request shows who is there now; nobody new has been asked.`],
    ],
  };
  const [summary, told] = text[wake.kind] ?? ["Something changed on this person's request.", [`${people} has it.`]];
  const facts = LOOKS_FOR_PEOPLE.has(wake.kind) && !request.hiring ? [...told, await lookingNote(store, request.id, folder)] : told;
  return { ...base, side: "request", ...(request.hiring ? { hiring: true as const } : {}), summary, facts, refs: [folder], ...(room ? { room } : {}) };
}

/** The wakes in which Harper looks for people or decides whom to ask next. */
const LOOKS_FOR_PEOPLE: ReadonlySet<Wake["kind"]> = new Set(["request_started", "request_quiet", "person_available", "answer_received", "answer_withdrawn"]);
/** As much of the note as a wake carries; the rest is read from the file. */
const NOTE_CARRIED = 6000;

/**
 * Harper's note on the request from the runs before this one. Each wake is a new run that remembers nothing, so
 * without it the same people are read and weighed again each time and what was meant to come next is lost.
 */
async function lookingNote(store: ConnectionStore, requestId: string, folder: string) {
  const note = await store.readFile(requestFile(requestId, LOOKING_FILE));
  const path = `${folder}${LOOKING_FILE}`;
  if (!note?.body.trim())
    return `${path} does not exist yet. It is your own note for the runs after this one, which start knowing nothing of this one: whom you considered and left out and why, where you looked, what you mean to do next. Only runs without the asker read it.`;
  const body = note.body.trim();
  return `${path}, your note from earlier runs, last written ${note.updatedAt.slice(0, 10)}${body.length > NOTE_CARRIED ? ` (its first ${NOTE_CARRIED} characters; the file has the rest)` : ""}:\n${body.slice(0, NOTE_CARRIED)}`;
}

/**
 * What is on record about why someone who said yes still waits: whether the asking side chose to meet another person
 * since, and whether silence has already brought the request back to its Harper.
 */
function stillWaitingWhy({ request, pairs }: RequestBundle, pair: PairState) {
  const chosen = choseSomeoneElse(pairs, pair);
  const looked = request.quietLooks
    ? `Its Harper was brought back to the request ${request.quietLooks === 1 ? "once" : `${request.quietLooks} times`} since, the last time on ${(request.lookedAt ?? request.movedAt).slice(0, 10)}.`
    : "";
  return [
    chosen ? `On ${chosen.slice(0, 10)} it decided to meet another person who had said yes to the same request, and it has not said whether it will meet this person as well.` : "Why it has not decided is not on record.",
    looked,
  ].filter(Boolean).join(" ");
}

/** What the last SEARCH.md has that the one before it had not, when there was one. */
async function newInFound(store: ConnectionStore, requestId: string) {
  const changes = (await store.facts({ requestId, kinds: ["found_more"] })).at(-1)?.info.changes;
  return typeof changes === "string" && changes ? ` They have had an earlier one; since then:\n\n${changes}\n\n` : "";
}

/**
 * SEARCH.md of a hire for the message that brings it. The desk writes it to the company, sentence by sentence, knowing
 * who has been asked and who has not; told in other words it lost its links and its caution not to ask around about the
 * people in it (a world run, 2026-12-23). So it is in the wake, whole, and the wake says what it is.
 */
async function foundForMessage(store: ConnectionStore, requestId: string, folder: string) {
  const found = (await store.readFile(requestFile(requestId, FOUND_FILE)))?.body.trim() ?? "";
  const changes = (await store.facts({ requestId, kinds: ["found_more"] })).at(-1)?.info.changes;
  const written = "It is written to them in your voice, and each sentence in it about a person was written knowing who has been asked and who has not, so one left out or put differently can say something untrue of them.";
  return typeof changes === "string" && changes
    ? `${folder}SEARCH.md changed. ${written} They have read the earlier one, so your message is what is new in it, as it is written there, links included; what you say of your own goes around it. Since the earlier one:\n\n${changes}\n\nAll of it as it stands now:\n\n${found}`
    : `${folder}SEARCH.md has it. ${written} It is the text of your message as it stands, links included; what you say of your own goes around it.\n\n${found}`;
}

async function questionsText(store: ConnectionStore, requestId: string, folder: string) {
  const questions = (await store.readFile(requestFile(requestId, QUESTIONS_FILE)))?.body.trim();
  return questions ? [`What is still needed from them (${folder}QUESTIONS.md, for you alone):\n\n${questions}`] : [];
}

/** Which wake for silence this is: a fact for Harper's judgment of how often to bring the same thing back (skills/people-search). */
const nthTime = (count: number) => ["first", "second", "third"][Math.max(1, count) - 1] ?? `${count}th`;

/** Silence on a full-time hire: only what waits for them. That the looking goes on is not said, since it is no news to anyone. */
async function quietHire(store: ConnectionStore, bundle: RequestBundle, folder: string, people: string, now: Date): Promise<[string, string[]]> {
  const { request, pairs } = bundle;
  const days = Math.max(1, Math.floor((now.getTime() - Date.parse(request.movedAt)) / 86_400_000));
  const waiting = pairs.filter(pair => knownToAsker(request, pair) && pair.answer === "yes" && !pair.decision && !pair.connectedAt).length;
  const [found, share] = await Promise.all([FOUND_FILE, SHARE_FILE].map(name => store.readFile(requestFile(request.id, name))));
  return [
    `This person has not answered for days about their hire at ${request.hiring!.company}.`,
    [
      `${folder}: nothing has come from them since ${request.movedAt.slice(0, 10)}, ${days} ${days === 1 ? "day" : "days"} ago.`,
      waiting ? `${waiting} ${waiting === 1 ? "person" : "people"} you brought to them ${waiting === 1 ? "waits" : "wait"} for their decision (${people}).` : "",
      found?.body.trim() ? `${folder}SEARCH.md is what they were last brought, on ${found.updatedAt.slice(0, 10)}.` : "",
      share?.body.trim() ? "" : "SHARE.md is not written yet, so nobody has been written to.",
      ...await questionsText(store, request.id, folder),
      `This is the ${nthTime(request.quietLooks)} time silence wakes you for it. If nothing changes and it stays open, it wakes you again in about ${quietWaitDays(request.quietLooks)} days.`,
    ].filter(Boolean),
  ];
}

/**
 * What a wake for silence says: how long, what was tried and when, who waits on whom, and when it comes back. `share`:
 * SHARE.md's revision now. These lines are what the message to the asker is written from, so with fewer than
 * ASKED_SHOWN_FROM people asked they carry no number.
 */
function quietText(bundle: RequestBundle, folder: string, people: string, share: number | null, now: Date): [string, string[]] {
  const { request, pairs } = bundle;
  const dayOf = (at: string) => at.slice(0, 10);
  const daysSince = (at: string) => Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 86_400_000));
  const dayCount = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;
  const days = Math.max(1, daysSince(request.movedAt));
  const waitingPairs = waitingForDecision(bundle);
  const waiting = waitingPairs.length;
  const asked = pairs.filter(pair => pair.origin === "asked");
  const unanswered = asked.filter(pair => !pair.answer).length;
  const few = asked.length < ASKED_SHOWN_FROM;
  const declined = pairs.filter(pair => pair.answer === "no").length;
  const connected = pairs.filter(pair => pair.connectedAt).sort((a, b) => Date.parse(a.connectedAt!) - Date.parse(b.connectedAt!));
  const rounds = new Map<string, number>();
  for (const pair of asked) rounds.set(dayOf(pair.startedAt), (rounds.get(dayOf(pair.startedAt)) ?? 0) + 1);
  const saidYes = pairs.some(pair => pair.answer === "yes" || pair.connectedAt);
  const standing = [
    rounds.size ? `You asked people on ${[...rounds].map(([day, count]) => (few ? day : `${day} (${count})`)).join(", ")}.` : "",
    ...waitingPairs.slice(0, 5).map(pair => `${personRef(pair.personId)} said yes on ${dayOf(pair.answeredAt ?? pair.startedAt)} and has waited ${dayCount(daysSince(pair.answeredAt ?? pair.startedAt))} for this person's decision.`),
    waiting > 5 ? `${waiting - 5} more wait as well.` : "",
    connected.length && waiting
      ? `Their side decided to meet ${personRef(connected.at(-1)!.personId)} on ${dayOf(connected.at(-1)!.connectedAt!)}; ${waiting === 1 ? "the one who waits has" : "those who wait have"} been told nothing since.`
      : connected.length ? `${connected.length} ${connected.length === 1 ? "was" : "were"} connected earlier.` : "",
    unanswered ? `${!few ? `${unanswered} asked ${unanswered === 1 ? "has" : "have"} not` : unanswered === asked.length ? "Nobody asked has" : "Not everyone asked has"} answered, and nobody is asked twice.` : "",
    declined && !few ? `${declined} answered not now.` : declined && !unanswered && !waiting ? "The people asked answered not now." : "",
    turnedDownFor(pairs, declined),
    asked.length && !saidYes ? "Nobody has said yes so far." : "",
    !pairs.length && !request.widenedAt ? "Nobody has been asked." : "",
    request.widenedAt ? `You have also looked outside the people Harper knows since ${dayOf(request.widenedAt)}.` : "",
    share === null ? "SHARE.md is not written yet." : "",
  ].filter(Boolean).join(" ");
  // quietLooks counts this wake too: the fact is written before the text is made.
  const again = request.quietLooks > 1;
  const waits = waitingOn(bundle);
  return [
    waits === "after_choice" ? "This person chose someone to meet, and others who said yes to the same request have heard nothing."
      : waits === "yes" ? "Someone said yes to this person's request and waits for a decision that has not come."
        : "Nothing has happened for days on a request this person made.",
    [
      `${folder}: ${request.lookingSince ? `looking for people began on ${dayOf(request.lookingSince)}, ${dayCount(daysSince(request.lookingSince))} ago. ` : ""}The last thing that happened on it was on ${dayOf(request.movedAt)}, ${dayCount(days)} ago. ${standing} ${people} has where each person stands.`,
      [
        `This is the ${nthTime(request.quietLooks)} time silence wakes you for this request${again ? ", and neither the people asked nor this person has done anything on it since the time before" : ""}.`,
        `If nothing changes and it stays open, it wakes you again in about ${quietWaitDays(request.quietLooks, waits)} days.`,
      ].join(" "),
    ],
  ];
}

/** News of a room's request that its members see or decide together. */
const ROOM_NEWS: ReadonlySet<string> = new Set(["answer_received", "answer_withdrawn", "hand_raised", "note_received", "connected", "found_more", "needs_answer", "request_quiet"]);

/**
 * A room's request: before the member who made it is told in their own conversation, Harper says the news in the
 * room's conversation, where every member reads it. Once per run: the claim is a fact with the run's id, so a run
 * that starts over does not post twice. Returns what the member's own run should know about it ("" when nothing
 * was posted: not a room's request, not news for the room, or Harper had nothing to say there).
 */
export async function tellRoom(admin: TalentAdminClient, args: { runId: string; personId: string; payload: Partial<ConnectionRunPayload> | null | undefined }): Promise<string> {
  const { payload } = args;
  if (!payload?.room || payload.side !== "request" || !ROOM_NEWS.has(String(payload.kind))) return "";
  const store = await connectionStore(admin);
  const room = await loadRoom(store, payload.room.id);
  if (!room) return "";
  const where = `the conversation of the room "${room.name}"`;
  const claim = await store.addFact({ kind: "room_told", roomId: room.id, requestId: payload.requestId ?? null, body: payload.summary ?? "", key: `room-told:${args.runId}` });
  if (!claim) return `You already said this news in ${where}.`;
  const { runRoomReply } = await import("./roomTurn");
  const posted = await runRoomReply({
    admin, roomId: room.id, ...await speakerIn(admin, room.members, args.personId),
    notice: [payload.summary, ...(payload.facts ?? [])].filter(Boolean).join(" "),
  });
  if (!posted) return "";
  // The same news in the Slack channels the room is linked to. Loaded here: only a room linked to Slack needs that code.
  const { postRoomNewsToSlack } = await import("@/lib/connections/roomSlack");
  await postRoomNewsToSlack(store, room.id, posted.body);
  return `What you said about this just now in ${where}:\n\n${posted.body}`;
}

/**
 * The looking for a room's request has started: it runs in the room, so that when there is nobody to ask, the members
 * who asked hear it where they asked. Returns false for anything else, which is the woken person's own run.
 * Throws when the turn could not run, so the background run is tried again; a person is asked once either way.
 */
export async function lookForRoom(admin: TalentAdminClient, args: { personId: string; payload: Partial<ConnectionRunPayload> | null | undefined }): Promise<boolean> {
  const { payload } = args;
  if (!payload?.room || payload.kind !== "request_started") return false;
  const room = await loadRoom(await connectionStore(admin), payload.room.id);
  if (!room?.members.size) return true;
  const { runRoomTurn } = await import("./roomTurn");
  await runRoomTurn({
    admin, roomId: room.id, looking: true, ...await speakerIn(admin, room.members, args.personId),
    notice: [payload.summary, ...(payload.facts ?? [])].filter(Boolean).join(" "),
  });
  return true;
}

/** Whose view of the room a turn without a member has, and the language it is written in. */
async function speakerIn(admin: TalentAdminClient, members: ReadonlyMap<string, string>, woken: string) {
  const personId = members.has(woken) ? woken : [...members.keys()][0] ?? woken;
  const { data: setting } = await (admin as any).from("talent_setting").select("preferred_locale").eq("user_id", personId).maybeSingle()
    .then((result: { data: { preferred_locale?: string | null } | null }) => result, () => ({ data: null }));
  return { personId, locale: setting?.preferred_locale ?? null };
}

/** Kinds where each other person matters by themselves; the rest wake once per request and day. */
const PER_PERSON: ReadonlySet<Wake["kind"]> = new Set(["ask_received", "hand_raised", "decision_received", "connected", "after_connection", "before_meeting", "after_meeting"]);
/** Kinds that can happen again the same day between the same two people, each time as something new to say. */
const EVERY_TIME: ReadonlySet<Wake["kind"]> = new Set(["note_received", "found_more", "needs_answer", "answer_received", "answer_withdrawn", "meeting_set", "meeting_cancelled"]);

/** A yes said again later the same day starts the looking again; the same yes taken twice does not. */
const BY_THE_MINUTE: ReadonlySet<Wake["kind"]> = new Set(["request_started"]);

/** What keeps one piece of news from starting two runs: `opportunity_discovery_run.dedupe_key` is unique. */
export function wakeKey(wake: Wake, now: Date) {
  const when = EVERY_TIME.has(wake.kind) ? now.toISOString() : BY_THE_MINUTE.has(wake.kind) ? now.toISOString().slice(0, 16) : new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  return ["career-connection", wake.personId, wake.kind, wake.requestId, PER_PERSON.has(wake.kind) || EVERY_TIME.has(wake.kind) ? wake.otherId ?? "-" : "-", when].join(":");
}

/** Wakes that bring nothing new to tell their person: time that passed. */
const NOTHING_NEW: ReadonlySet<Wake["kind"]> = new Set(["still_waiting", "after_connection", "before_meeting", "after_meeting"]);

/**
 * The same wake for someone who is not a member: a turn of their Harper on the mail thread with them (guestTurn.ts),
 * given what a member's run is given (events/builders.ts: the summary, the facts, and that they have not been told).
 */
export function guestWakeJob(wake: Wake, payload: ConnectionRunPayload, now: Date = new Date()): CareerAgentReplyJob {
  const key = wakeKey(wake, now);
  const notice = [payload.summary, ...payload.facts, NOTHING_NEW.has(wake.kind) ? "" : "They have not been told about this."].filter(Boolean).join(" ");
  return { userId: wake.personId, conversationId: wake.personId, replyId: `guest:${key}`, checkpointKey: "wake", guestTurn: { key, notice } };
}

const startRun: WakeDelivery = async (admin, wake, payload) => {
  if (await guestById(await connectionStore(admin), wake.personId)) {
    const { enqueueCareerAgentReply } = await import("@/lib/career/agentReplyQueue");
    await enqueueCareerAgentReply(guestWakeJob(wake, payload));
    return;
  }
  await startConnectionRun(admin, {
    personId: wake.personId, payload, dedupeKey: wakeKey(wake, new Date()),
    // What a paused default run stops (careerEmailSubscription.server.ts): another person's request that Harper
    // brings on its own. News on a request of theirs, or on one they said yes to, is the result of what they asked for.
    contactScope: wake.kind === "ask_received" ? "matching" : "delegated_work",
  });
};

/**
 * Starts a background run of a person's Harper. False when none started: the person has never opened Career and has no
 * conversation to run in, or `dedupeKey` was already used.
 */
export async function startConnectionRun(admin: TalentAdminClient, args: {
  id?: string; personId: string; payload: ConnectionRunPayload; dedupeKey: string; contactScope: "matching" | "delegated_work";
}): Promise<boolean> {
  const db = admin as any;
  const { personId, payload } = args;
  const { data: conversation, error: conversationError } = await db.from("talent_conversations").select("id")
    .eq("user_id", personId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (conversationError) throw new Error(conversationError.message);
  if (!conversation?.id) return false;
  const conversationId = String(conversation.id);
  const { data: last, error: lastError } = await db.from("talent_messages").select("id")
    .eq("conversation_id", conversationId).eq("user_id", personId).eq("role", "user")
    .order("id", { ascending: false }).limit(1).maybeSingle();
  if (lastError) throw new Error(lastError.message);
  const [{ careerExecutionEnvironment }, { enqueueCareerAgentReply }] = await Promise.all([
    import("@/lib/career/executionEnvironment"),
    import("@/lib/career/agentReplyQueue"),
  ]);
  const id = args.id ?? crypto.randomUUID();
  const replyId = `background:${id}`;
  const { error } = await db.from("opportunity_discovery_run").insert({
    id, talent_id: personId, conversation_id: conversationId,
    trigger: CONNECTION_RUN_TRIGGER, run_mode: "immediate", status: "handed_off",
    dedupe_key: args.dedupeKey, target_recommendation_count: 0,
    trigger_payload: {
      runContract: "career_agent_v1",
      instruction: payload.summary,
      connection: payload,
      contactScope: args.contactScope,
      agentInvocation: {
        replyId, sourceMessageCursor: Number(last?.id ?? 0), acceptedAt: new Date().toISOString(),
        executionEnvironment: careerExecutionEnvironment(),
      },
    },
  });
  if (error) {
    if (error.code === "23505") return false; // Already woken for this today.
    throw new Error(error.message);
  }
  await enqueueCareerAgentReply({ userId: personId, conversationId, replyId, backgroundRunId: id, checkpointKey: `accepted:${id}` });
  return true;
}

/** Never fails its caller: what crossed is already recorded, and the woken side also sees it on its next run and screen. */
export async function deliverWakes(admin: TalentAdminClient, wakes: readonly Wake[], now: Date = new Date()): Promise<void> {
  if (!wakes.length) return;
  const store = await connectionStore(admin);
  const desks = new Set<string>();
  for (const given of wakes) {
    try {
      const goes = await hireNews(store, given);
      if (goes !== "asker") desks.add(given.requestId);
      if (goes === "desk") continue;
      const to = await askingSideNow(store, given);
      if (!to) continue;
      // Two people just connected: the asked person's Harper is woken with it. Marked, so that the scan leaves this
      // pair alone (finishConnections).
      if (to.wake.kind === "connected" && await onAskedSide(store, to.wake)) await firstNews(store, to.wake, now);
      const payload = await describeWake(admin, store, to.wake, now);
      if (!payload) continue;
      const whole = to.handedOn ? { ...payload, facts: [...payload.facts, HANDED_ON] } : payload;
      const holds = taken[OVERRIDE]?.holds ?? true;
      if (holds && (await waitsForContactHours(admin, to.wake, now) || (GATHERED.has(to.wake.kind) && !(await firstNews(store, to.wake, now))))) await holdWake(store, to.wake);
      else await starter()(admin, to.wake, whole);
    } catch (error) {
      console.warn("[connections] wake not delivered", { kind: given.kind, requestId: given.requestId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const requestId of desks) await keepDeskInStep(admin, store, requestId);
}

/** News for the asking side of a full-time hire that its desk works on: who answered, and that people may be written to. */
const DESK_NEWS: ReadonlySet<Wake["kind"]> = new Set(["request_started", "person_available", "answer_received", "hand_raised", "answer_withdrawn", "note_received"]);

/**
 * Who hears a wake of a full-time hire. The desk sees whoever answered first, and the asker hears of a person from its
 * recommendation; from then on what that person says or takes back reaches both. Any other request: its people, as ever.
 */
async function hireNews(store: ConnectionStore, wake: Wake): Promise<"asker" | "desk" | "both"> {
  const bundle = await loadRequest(store, wake.requestId);
  if (!bundle?.request.hiring || wake.kind === "found_more" || wake.kind === "needs_answer" || wake.kind === "request_quiet") return "asker";
  if (!DESK_NEWS.has(wake.kind) || bundle.pairs.some(pair => pair.personId === wake.personId)) return "both";
  const other = bundle.pairs.find(pair => pair.personId === wake.otherId);
  return (wake.kind === "answer_withdrawn" || wake.kind === "note_received") && other && knownToAsker(bundle.request, other) ? "both" : "desk";
}

async function onAskedSide(store: ConnectionStore, wake: Wake) {
  const bundle = await loadRequest(store, wake.requestId);
  return Boolean(bundle?.pairs.some(pair => pair.personId === wake.personId));
}

// --- wakes that wait ----------------------------------------------------------------------------------------------

/**
 * News nobody is waiting for this minute follows the hours Harper keeps when it comes on its own (08:00 to 20:00 in
 * their time, schedules/contactHours.ts): someone else's request, a person who may fit theirs now, and what a search of
 * days or weeks found or needs. Every other wake is news
 * of something the person started (their request, their yes) and goes at once, like the rest of the work they
 * handed over.
 */
const KEEPS_HOURS: ReadonlySet<Wake["kind"]> = new Set(["ask_received", "person_available", "found_more", "needs_answer"]);
export function waitsForHours(kind: Wake["kind"], now: Date, timeZone: string) {
  return KEEPS_HOURS.has(kind) && !inContactHours(now, timeZone);
}

async function personTimeZone(admin: TalentAdminClient, personId: string) {
  return (await readerOf(admin, await connectionStore(admin), personId)).timeZone;
}

async function waitsForContactHours(admin: TalentAdminClient, wake: Wake, now: Date) {
  return KEEPS_HOURS.has(wake.kind) && waitsForHours(wake.kind, now, await personTimeZone(admin, wake.personId));
}

/**
 * News for the asking side that comes in bursts: people asked together answer on the same evening, and an open
 * request can bring ten hands in an hour. The first is told at once; the rest wait until three hours after the last
 * telling and until the person's contact hours, and one run brings them together.
 */
const GATHERED: ReadonlySet<Wake["kind"]> = new Set(["answer_received", "answer_withdrawn", "hand_raised"]);
export const GATHER_MS = 3 * 3_600_000;
const toldPath = (wake: Wake) => `told/${wake.personId}/${wake.requestId}`;

/** The last telling about a request: when, and the gathered wakes a run took with it when it started. */
type Told = { at: string; runId?: string; joined?: Wake[] };

/** Whether this news may be told now. The file records the last telling; of two machines at once, one gets to write it. */
async function firstNews(store: ConnectionStore, wake: Wake, now: Date) {
  const last = await store.readFile(toldPath(wake));
  if (last && now.getTime() - Date.parse((JSON.parse(last.body) as Told).at) < GATHER_MS) return false;
  try {
    await store.writeFile(toldPath(wake), JSON.stringify({ at: now.toISOString() } satisfies Told), last?.revision ?? null, null);
    return true;
  } catch (error) {
    if (error instanceof StoreConflict) return false;
    throw error;
  }
}

const HELD = "held/";
const heldPath = (wake: Wake) => `${HELD}${wake.personId}/${wake.requestId}`;
const sameWake = (a: Wake, b: Wake) => a.kind === b.kind && a.otherId === b.otherId;

/** Wakes waiting for their time: one file per person and request with the wakes in order, removed when they start. */
async function holdWake(store: ConnectionStore, wake: Wake) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const file = await store.readFile(heldPath(wake));
    const waiting = file ? JSON.parse(file.body) as Wake[] : [];
    if (waiting.some(item => sameWake(item, wake))) return;
    try {
      await store.writeFile(heldPath(wake), JSON.stringify([...waiting, wake]), file?.revision ?? null, null);
      return;
    } catch (error) {
      if (!(error instanceof StoreConflict)) throw error; // Another wake was held at the same moment; add to it.
    }
  }
  throw new Error("the held wakes kept changing");
}

/** Takes wakes out of a held file, leaving what was held there meanwhile. */
async function takeHeld(store: ConnectionStore, path: string, taken: readonly Wake[]) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const file = await store.readFile(path);
    if (!file) return;
    const left = (JSON.parse(file.body) as Wake[]).filter(wake => !taken.some(item => sameWake(item, wake)));
    try {
      if (left.length) await store.writeFile(path, JSON.stringify(left), file.revision, null);
      else await store.deleteFile(path, file.revision);
      return;
    } catch (error) {
      if (!(error instanceof StoreConflict)) throw error;
    }
  }
  throw new Error("the held wakes kept changing");
}

/**
 * Whether a held wake still says something its person does not know: an ask nobody answered, a yes nobody decided on.
 * `held` is everything that waited with it.
 */
function stillNews(wake: Wake, bundle: RequestBundle, held: readonly Wake[]) {
  if (bundle.request.closedAt) return false;
  if (wake.kind === "person_available" || wake.kind === "found_more" || wake.kind === "needs_answer") return true;
  if (wake.kind === "ask_received") return bundle.pairs.some(pair => pair.personId === wake.personId && !pair.answer);
  const other = bundle.pairs.find(pair => pair.personId === wake.otherId);
  if (!other) return false;
  // Taken back before the yes was told: they never heard of this person, so there is nothing to take back.
  if (wake.kind === "answer_withdrawn") return tookBack(other) && !held.slice(0, held.indexOf(wake)).some(item => item.otherId === wake.otherId);
  // The last of the people asked said not now: news only while nobody else has been asked since.
  if (other.answer !== "yes") return !bundle.pairs.some(pair => pair.origin === "asked" && !pair.answer);
  return !other.decision && !other.connectedAt;
}

/** Several pieces of news about one request as the event of one run. */
export function gatherNews(payloads: readonly ConnectionRunPayload[]): ConnectionRunPayload {
  if (payloads.length === 1) return payloads[0];
  const all = (read: (payload: ConnectionRunPayload) => string[]) => [...new Set(payloads.flatMap(read))];
  return { ...payloads[0], summary: `${payloads.length} things happened on this person's request since you last wrote about it.`, facts: all(payload => payload.facts), refs: all(payload => payload.refs) };
}

/** The news of several wakes, each as the person it goes to now would read it. */
async function describeAll(admin: TalentAdminClient, store: ConnectionStore, wakes: readonly Wake[]) {
  const told: Array<{ wake: Wake; payload: ConnectionRunPayload }> = [];
  for (const wake of wakes) {
    const to = await askingSideNow(store, wake);
    const payload = to && await describeWake(admin, store, to.wake);
    if (to && payload) told.push({ wake: to.wake, payload: to.handedOn ? { ...payload, facts: [...payload.facts, HANDED_ON] } : payload });
  }
  return told;
}

/**
 * A run that starts with news of a request reads the whole request, so what was gathered in the meantime is in what
 * it writes. It takes those wakes with it: told apart, a second run said the same again three hours later. The told
 * file keeps what the run took, so a run that starts over takes the same.
 */
export async function joinGathered(admin: TalentAdminClient, args: { runId: string; payload: ConnectionRunPayload; personId: string; now?: Date }): Promise<ConnectionRunPayload> {
  const { payload } = args;
  if (payload.side !== "request" || !GATHERED.has(payload.kind as Wake["kind"])) return payload;
  const store = await connectionStore(admin);
  const at = { personId: args.personId, requestId: payload.requestId } as Wake;
  const last = await store.readFile(toldPath(at));
  const before = last ? JSON.parse(last.body) as Told : null;
  const held = before?.runId === args.runId ? null : await store.readFile(heldPath(at));
  const joined = before?.runId === args.runId ? before.joined ?? [] : (held ? JSON.parse(held.body) as Wake[] : []).filter(wake => GATHERED.has(wake.kind));
  if (before?.runId !== args.runId) {
    await store.writeFile(toldPath(at), JSON.stringify({ at: (args.now ?? new Date()).toISOString(), runId: args.runId, joined } satisfies Told), last?.revision ?? null, null);
    if (joined.length) await takeHeld(store, heldPath(at), joined);
  }
  const bundle = joined.length ? await loadRequest(store, payload.requestId) : null;
  const more = bundle ? await describeAll(admin, store, joined.filter(wake => stillNews(wake, bundle, joined))) : [];
  return gatherNews([payload, ...more.map(item => item.payload)]);
}

/** Starts the held wakes whose time has come. What was answered, decided or closed meanwhile is dropped. */
async function releaseHeldWakes(admin: TalentAdminClient, store: ConnectionStore, now: Date, start: WakeDelivery) {
  let released = 0;
  for (const file of await store.listFiles(HELD)) {
    try {
      const waiting = JSON.parse(file.body) as Wake[];
      const first = waiting[0];
      if (!inContactHours(now, await personTimeZone(admin, first.personId))) continue;
      const bundle = await loadRequest(store, first.requestId);
      const news = bundle ? waiting.filter(wake => stillNews(wake, bundle, waiting)) : [];
      if (news.some(wake => GATHERED.has(wake.kind)) && !(await firstNews(store, first, now))) continue;
      const told = await describeAll(admin, store, news);
      // Taken out before the run starts, so that the run does not find them again; put back if it could not start.
      await takeHeld(store, file.path, waiting);
      if (!told.length) continue;
      try {
        await start(admin, told[0].wake, gatherNews(told.map(item => item.payload)));
        released += 1;
      } catch (error) {
        for (const wake of news) await holdWake(store, wake);
        throw error;
      }
    } catch (error) {
      console.warn("[connections] held wake not released", { path: file.path, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return released;
}

// --- the scan -----------------------------------------------------------------------------------------------------

const SCAN_MARK = "scan/last";
/** Quiet requests are counted in days, so looking for them a few times an hour is enough. */
const SCAN_EVERY_MS = 20 * 60_000;

/**
 * The part of Career's periodic scan that belongs to requests between people: wakes both sides of a meeting a day
 * before it and 30 minutes after it (every time it is called, since those are counted in minutes), starts the wakes
 * that waited for contact hours or were gathered, finishes connections that were cut off, looks after yeses nobody
 * decided on and connections nothing came of, and wakes the asking side of each request on which nothing has
 * happened for days (the last two during that person's contact hours; otherwise the next scan finds them again).
 *
 * The caller scans every minute or so, on any number of machines. One mark file decides whose turn it is: the
 * scan that moves the mark forward does the work, and the others see a fresh mark or lose the write.
 */
export async function tickConnections(admin: TalentAdminClient, options: { now?: Date; force?: boolean } = {}): Promise<{ scanned: boolean; released: number; connected: number; lookedAfter: number; quiet: number; meetings: number }> {
  const none = { scanned: false, released: 0, connected: 0, lookedAfter: 0, quiet: 0, meetings: 0 };
  if (!CONNECTIONS_AVAILABLE) return none;
  const now = options.now ?? new Date();
  const store = await connectionStore(admin);
  const meetings = await wakeForMeetings(admin, store, now, starter()).catch(error => {
    console.warn("[connections] meetings were not looked at", error instanceof Error ? error.message : String(error));
    return 0;
  });
  none.meetings = meetings;
  // What the desks of full-time hires left for this side: each is taken once, whichever machine gets to it.
  await takeFromDesks(admin, store, now).then(wakes => deliverWakes(admin, wakes, now), error =>
    console.warn("[connections] the desks were not read", error instanceof Error ? error.message : String(error)));
  const mark = await store.readFile(SCAN_MARK);
  if (!options.force && mark && now.getTime() - Date.parse(mark.body) < SCAN_EVERY_MS) return none;
  try {
    await store.writeFile(SCAN_MARK, now.toISOString(), mark?.revision ?? null, null);
  } catch (error) {
    if (error instanceof StoreConflict) return none;
    throw error;
  }
  for (const requestId of await hiringRequestIds(store, now)) await keepDeskInStep(admin, store, requestId);
  const start = starter();
  const released = await releaseHeldWakes(admin, store, now, start);
  const connected = await finishConnections(admin, store, now);
  let quiet = 0;
  const askerWoken = new Set<string>();
  for (const { bundle, days } of await quietRequests(store, now)) {
    try {
      const to = await askingSideNow(store, { personId: bundle.request.madeBy, kind: "request_quiet", requestId: bundle.request.id, otherId: null });
      if (!to || !inContactHours(now, await personTimeZone(admin, to.wake.personId))) continue;
      const wake = await noticeQuiet(store, bundle.request, days);
      if (!wake) continue;
      const payload = await describeWake(admin, store, to.wake, now);
      if (!payload) continue;
      await start(admin, to.wake, to.handedOn ? { ...payload, facts: [...payload.facts, HANDED_ON] } : payload);
      askerWoken.add(bundle.request.id);
      quiet += 1;
    } catch (error) {
      console.warn("[connections] quiet request not woken", { requestId: bundle.request.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  // After the asking sides: someone who waits is not told so in the pass that wakes their asker.
  const lookedAfter = await lookAfterPairs(admin, store, now, start, askerWoken);
  await lookAtNewPeople(admin, store, now).catch(error =>
    console.warn("[connections] new people were not looked at", error instanceof Error ? error.message : String(error)));
  return { scanned: true, released, connected, lookedAfter, quiet, meetings };
}

const NEW_PEOPLE_MARK = "scan/people";
/** At most this many people a day are held against the living requests; more than that joined at once is a launch, and the next silence finds them. */
const NEW_PEOPLE_A_DAY = 50;

/**
 * Once a day, the people who got connections since the last look are held against the living requests, as when
 * someone's MATCHING.md changes: a request that found nobody last week may have its person now, and nothing else
 * would bring it back before its next silence. No model is called unless a request is among the few this person is
 * closest to (findRequestsForPerson).
 */
async function lookAtNewPeople(admin: TalentAdminClient, store: ConnectionStore, now: Date) {
  const mark = await store.readFile(NEW_PEOPLE_MARK);
  const since = mark ? Date.parse(mark.body) : now.getTime();
  if (mark && now.getTime() - since < 86_400_000) return;
  try {
    await store.writeFile(NEW_PEOPLE_MARK, now.toISOString(), mark?.revision ?? null, null);
  } catch (error) {
    if (error instanceof StoreConflict) return;
    throw error;
  }
  // The first look has nothing before it: everyone there was already there for whoever looked for people.
  if (!mark) return;
  const joined = (await store.listFiles("on/")).filter(file => Date.parse(file.updatedAt) >= since).map(file => file.path.slice("on/".length));
  for (const personId of joined.slice(0, NEW_PEOPLE_A_DAY)) await personBecameAvailable(admin, personId);
}

/**
 * Wakes each side of a meeting once a day before it starts and once 30 minutes after it ends, whatever the hour: the
 * second is the moment the person still has it fresh. A member who has left the room is not woken for its meeting.
 */
async function wakeForMeetings(admin: TalentAdminClient, store: ConnectionStore, now: Date, start: WakeDelivery) {
  let woken = 0;
  for (const due of await dueMeetingWakes(store, now)) {
    try {
      const { request, wake } = due;
      if (request.home.kind === "room" && due.side === "request" && !(await roomMembers(store, request.home.id)).includes(wake.personId)) continue;
      const payload = await describeWake(admin, store, wake, now);
      if (!payload || !(await noticeMeetingWake(store, due))) continue;
      await start(admin, wake, payload);
      woken += 1;
    } catch (error) {
      console.warn("[connections] meeting wake not started", { requestId: due.request.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return woken;
}

/** Wakes one side for a yes nobody decided on, or two connected people with no meeting and nothing since, once each, in that person's contact hours. */
async function lookAfterPairs(admin: TalentAdminClient, store: ConnectionStore, now: Date, start: WakeDelivery, askerWoken: ReadonlySet<string>) {
  let woken = 0;
  for (const look of await neglectedPairs(store, now)) {
    try {
      const { request, wake } = look;
      // The asking side was woken for this request's silence in this same pass, and that run may decide on this person
      // or close the request, each of which reaches them as news of its own. Told now that they are still waiting,
      // they got "keep waiting or withdraw?" and, three minutes later, "the request was closed" (a world run,
      // 2026-12-23). The look stays due: the next pass brings it if they still wait.
      if (wake.kind === "still_waiting" && askerWoken.has(request.id)) continue;
      // The member who decided to meet has left the room: its files are closed to them, and the room did not meet anyone.
      if (request.home.kind === "room" && look.side === "request" && !(await roomMembers(store, request.home.id)).includes(wake.personId)) continue;
      if (!inContactHours(now, await personTimeZone(admin, wake.personId))) continue;
      const payload = await describeWake(admin, store, wake, now);
      if (!payload || !(await noticeNeglect(store, look))) continue;
      await start(admin, wake, payload);
      woken += 1;
    } catch (error) {
      console.warn("[connections] pair not looked after", { requestId: look.request.id, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return woken;
}

/** A run that brought someone else's request to their Harper ended: unless it turned it down, their page shows it now. */
export async function finishAskRun(admin: TalentAdminClient, run: { talent_id: string; trigger_payload?: Record<string, any> | null }): Promise<void> {
  const connection = run.trigger_payload?.connection as Partial<ConnectionRunPayload> | undefined;
  if (connection?.kind !== "ask_received" || !connection.requestId) return;
  await markWeighed(await connectionStore(admin), { requestId: connection.requestId, personId: run.talent_id });
}

/** A decision to meet is still being carried out for this long. */
const CONNECTING_MS = 10 * 60_000;

/**
 * Two people were connected and the process stopped before the asked person's Harper was woken: done now. Only for
 * a day, since after that both sides have seen it in their files and on their pages.
 */
async function finishConnections(admin: TalentAdminClient, store: ConnectionStore, now: Date) {
  let finished = 0;
  for (const { request, pairs } of await loadRequests(store, await livingRequestIds(store))) {
    for (const pair of pairs) {
      // A pair connected before 2026-12-22 has its introduction mail, which was the news.
      const since = pair.connectedAt && !pair.introducedAt ? now.getTime() - Date.parse(pair.connectedAt) : 0;
      if (since < CONNECTING_MS || since > 86_400_000) continue;
      const wake: Wake = { personId: pair.personId, kind: "connected", requestId: request.id, otherId: pair.decidedBy ?? request.madeBy };
      if (await store.readFile(toldPath(wake))) continue;
      await deliverWakes(admin, [wake], now);
      finished += 1;
    }
  }
  return finished;
}

const HANDED_ON = "The member who made this request has left the room. This person is the member who has been in the room longest, so the news comes to them.";

/**
 * A room's request belongs to the people who are in the room now. News for its asking side goes to the member who
 * made it; once they have left, it goes to the member who has been in the room longest, and never to the one who
 * left: the people who said yes gave their name to the room. A decision another member made is not passed on this
 * way, because the member it would reach may be the one who made it.
 */
async function askingSideNow(store: ConnectionStore, wake: Wake): Promise<{ wake: Wake; handedOn: boolean } | null> {
  const bundle = await loadRequest(store, wake.requestId);
  const request = bundle?.request;
  if (!request || request.home.kind !== "room" || wake.personId !== request.madeBy) return { wake, handedOn: false };
  const members = await roomMembers(store, request.home.id);
  if (members.includes(wake.personId)) return { wake, handedOn: false };
  if (wake.kind === "connected" || !members.length) return null;
  return { wake: { ...wake, personId: members[0] }, handedOn: true };
}

/**
 * After a person's MATCHING.md changed: the owners of requests they might now fit are told to look again.
 * Nothing names the person; each owner's Harper finds them, or not, with its own request's context.
 */
export async function personBecameAvailable(admin: TalentAdminClient, personId: string): Promise<void> {
  const store = await connectionStore(admin);
  const requests = await findRequestsForPerson(admin, store, { personId, limit: 3 });
  await deliverWakes(admin, requests.map(({ request }) => ({ personId: request.madeBy, kind: "person_available" as const, requestId: request.id, otherId: null })));
}
