/**
 * The current state of requests, pairs (one request and one person) and rooms, read by folding the ledger's
 * facts in the order they were written. Nothing here is stored: change a rule below and every state follows.
 */
import { isRoomRole, isTurnDown, type Fact, type FactKind, type Home, type RoomRole, type TurnDown } from "./types";

export type RequestState = {
  id: string;
  /** The folder name Harper and the screens use. Unique within its home. */
  slug: string;
  home: Home;
  /** The person whose Harper took the request; news about it goes to this person. */
  madeBy: string;
  madeAt: string;
  /** "asked": only people Harper asks hear of it. "open": anyone on Harper may see SHARE.md and raise a hand. */
  reach: "asked" | "open";
  closedAt: string | null;
  closedWhy: string;
  /** Closed by the asker's Harper in a run without them, after silence had brought the decision to them and they did not answer. */
  closedUnanswered: boolean;
  /** Since when Harper also looks among people who are not members (widerSearch.ts), and what for. Harper's own choice: nothing the asker reads says it. */
  widenedAt: string | null;
  widenedFor: string;
  /**
   * A full-time hire whose fee they agreed to: since when, for which company, and what they agreed to. The headhunter's
   * desk looks for people, judges them and asks them (hiringDesk.ts); this side only talks with the asker.
   */
  hiring: { since: string; company: string; fee: string } | null;
  /**
   * Since when Harper looks for people for it: when the person asked for it (startLooking) or agreed to a hire's fee,
   * or the day it was opened again. Null for a request Harper drafted that they have not asked for.
   */
  lookingSince: string | null;
  /** The revisions of REQUEST.md and SHARE.md the last look started from: asked again, it looks again when they changed. */
  lookedWith: { request: number; share: number } | null;
  /** When anything last happened on this request. */
  movedAt: string;
  /** How many times its asking side was woken because nothing was happening, since something last happened. */
  quietLooks: number;
  /** When it was last woken for that. */
  lookedAt: string | null;
  /** When it was last closed, also after it was opened again: people who had said yes were told so then. */
  lastClosedAt: string | null;
};

/** One thing that crossed between the two sides. `value` is the answer (yes, no) or the decision (meet, pass). */
export type PairLine = {
  at: string;
  from: "requester" | "person" | "harper";
  kind: FactKind;
  text: string;
  value?: string;
  /** Written for the person's own side only: why their Harper answered no without asking them. */
  kept?: true;
  /** Why they turned it down, when they tapped a reason. Also for their own side only. */
  reason?: TurnDown;
  /** A meeting set or moved with this line. */
  meeting?: Pick<Meeting, "start" | "end" | "link">;
};

/** When the two meet. Harper opened the room and sent both the invitation (meetings.ts). */
export type Meeting = {
  /** ISO times in UTC. */
  start: string;
  end: string;
  /** The Google Meet room. It stays the same when the meeting is moved. */
  link: string;
  /** The invitation's id in both calendars, and how many times it was changed. */
  uid: string;
  sequence: number;
  setAt: string;
  /** Which side's Harper set it. */
  from: "requester" | "person";
  /** The people the invitation was mailed to. A test account, or a place mail is not sent from, gets none. */
  mailed: string[];
};

export type PairState = {
  requestId: string;
  personId: string;
  /** "asked": Harper asked them for the request. "raised": they raised a hand on an open request. */
  origin: "asked" | "raised";
  startedAt: string;
  /** Why they came to mind (asked), or what they wrote when raising a hand. */
  why: string;
  /** The asking side gave this person's name or address itself. Someone Harper found is unknown to it until they say yes. */
  named: boolean;
  /**
   * For someone outside Harper, whose profile Harper does not have: who they are in a line or two and the page that
   * says so, as Harper found them. The asking side reads it once they said yes.
   */
  about: string;
  link: string;
  answer: "yes" | "no" | null;
  /** "harper": their Harper judged it not worth bringing to them, without asking. Only their own side sees this. */
  answeredBy: "person" | "harper" | null;
  answeredAt: string | null;
  /** SHARE.md as it stood when they last had it before them (when it reached them, when they answered). */
  read: string;
  decision: "meet" | "pass" | null;
  decidedAt: string | null;
  /** Who on the asking side decided: the person who made the request, or another member of its room. */
  decidedBy: string | null;
  connectedAt: string | null;
  /** Before 2026-12-22 Harper sent the two one mail introducing them: when, and that mail (subject, a blank line, text). */
  introducedAt: string | null;
  introduction: string;
  /** The meeting that stands now; null when none is set or it was called off. */
  meeting: Meeting | null;
  /** What each side was already woken for about the meeting that stands: "before:ask", "after:request". */
  meetingWoken: string[];
  /** Their Harper read the request for them and did not turn it down (their page shows it from then on). */
  weighedAt: string | null;
  /** A full-time hire: when the asker was first told of them. Until then the asking side sees nothing of this person. */
  recommendedAt: string | null;
  /** What else their Harper may tell them when they ask, written by the desk that looks for people (its PITCH.md). */
  more: string;
  /** What a side was already woken to look after when nothing happened: "waiting", "connected:ask", "connected:request". */
  lookedAfter: string[];
  /** Everything that crossed between the two sides, oldest first. */
  lines: PairLine[];
};

export type RoomState = {
  id: string;
  slug: string;
  name: string;
  madeBy: string;
  madeAt: string;
  /** personId → when they joined. */
  members: Map<string, string>;
  /** personId → what they may do. Every member has one. */
  roles: Map<string, RoomRole>;
  /** Invited addresses that have not joined yet. */
  invited: string[];
  /** The same addresses → the role they join with, and when they were invited. */
  invites: Map<string, { role: RoomRole; at: string }>;
};

/** Every fact a room's state is read from. */
export const ROOM_KINDS = ["room_made", "room_renamed", "room_invited", "room_uninvited", "room_joined", "room_left", "room_role_set"] as const;

export const pairKey = (requestId: string, personId: string) => `${requestId}:${personId}`;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function foldRequests(facts: readonly Fact[]): Map<string, RequestState> {
  const requests = new Map<string, RequestState>();
  for (const fact of facts) {
    if (!fact.requestId) continue;
    if (fact.kind === "request_made") {
      requests.set(fact.requestId, {
        id: fact.requestId,
        slug: text(fact.info.slug),
        home: fact.roomId ? { kind: "room", id: fact.roomId } : { kind: "person", id: fact.actorId ?? "" },
        madeBy: fact.actorId ?? "",
        madeAt: fact.at,
        reach: "asked",
        closedAt: null,
        closedWhy: "",
        closedUnanswered: false,
        widenedAt: null,
        widenedFor: "",
        hiring: null,
        lookingSince: null,
        lookedWith: null,
        movedAt: fact.at,
        quietLooks: 0,
        lookedAt: null,
        lastClosedAt: null,
      });
      continue;
    }
    const request = requests.get(fact.requestId);
    if (!request) continue;
    // Being woken for silence, reading it for the person asked and saying it in the room are nothing happening on the
    // request: the silence goes on.
    if (fact.kind === "room_told" || fact.kind === "looked_after" || fact.kind === "weighed" || fact.kind === "questions_left" || fact.kind === "meeting_woken" || fact.kind === "meeting_invited") continue;
    // What the desk of a full-time hire does with people is not known to the asker, for whom nothing has moved.
    if (request.hiring && (fact.kind === "asked" || fact.kind === "answered" || fact.kind === "raised" || fact.kind === "note")) continue;
    if (fact.kind === "quiet_noticed") {
      request.quietLooks += 1;
      request.lookedAt = fact.at;
      continue;
    }
    request.movedAt = fact.at;
    // Asking more people and looking further are Harper's own moves on a silence nobody else broke. The wait starts
    // again from them, and the count of looks goes on: a request Harper keeps asking for would otherwise look new each
    // time, and its asker would never hear that a week went by without a yes.
    if (fact.kind !== "asked" && fact.kind !== "widened") {
      request.quietLooks = 0;
      request.lookedAt = null;
    }
    if (fact.kind === "request_opened") request.reach = "open";
    else if (fact.kind === "request_narrowed") request.reach = "asked";
    else if (fact.kind === "request_closed") {
      request.closedAt = request.lastClosedAt = fact.at;
      request.closedWhy = fact.body;
      request.closedUnanswered = fact.info.unanswered === true;
    } else if (fact.kind === "request_reopened") {
      // Reopened, it is known only to the people asked: showing it to everyone again is a decision of its own.
      request.closedAt = null;
      request.closedWhy = "";
      request.closedUnanswered = false;
      request.reach = "asked";
      if (request.lookingSince) request.lookingSince = fact.at;
    } else if (fact.kind === "looking_started") {
      request.lookingSince ??= fact.at;
      request.lookedWith = { request: Number(fact.info.request) || 0, share: Number(fact.info.share) || 0 };
    }
    else if (fact.kind === "widened") {
      request.widenedAt = fact.at;
      request.widenedFor = fact.body;
    } else if (fact.kind === "fee_agreed") {
      request.hiring ??= { since: fact.at, company: text(fact.info.company), fee: fact.body };
      request.lookingSince ??= fact.at;
    }
  }
  return requests;
}

export function foldPairs(facts: readonly Fact[]): Map<string, PairState> {
  const pairs = new Map<string, PairState>();
  for (const fact of facts) {
    if (!fact.requestId || !fact.personId) continue;
    const key = pairKey(fact.requestId, fact.personId);
    if (fact.kind === "asked" || fact.kind === "raised") {
      if (pairs.has(key)) continue;
      const raised = fact.kind === "raised";
      pairs.set(key, {
        requestId: fact.requestId,
        personId: fact.personId,
        origin: raised ? "raised" : "asked",
        startedAt: fact.at,
        why: fact.body,
        // Raising a hand is the person's yes.
        answer: raised ? "yes" : null,
        answeredBy: raised ? "person" : null,
        answeredAt: raised ? fact.at : null,
        read: text(fact.info.share),
        decision: null,
        decidedAt: null,
        decidedBy: null,
        connectedAt: null,
        introducedAt: null,
        introduction: "",
        meeting: null,
        meetingWoken: [],
        weighedAt: null,
        recommendedAt: null,
        more: text(fact.info.more),
        named: fact.info.named === true,
        about: text(fact.info.about),
        link: text(fact.info.link),
        lookedAfter: [],
        lines: [{ at: fact.at, from: raised ? "person" : "harper", kind: fact.kind, text: fact.body }],
      });
      continue;
    }
    const pair = pairs.get(key);
    if (!pair) continue;
    if (fact.kind === "answered") {
      pair.answer = fact.info.answer === "yes" ? "yes" : "no";
      pair.answeredBy = fact.info.by === "harper" ? "harper" : "person";
      pair.answeredAt = fact.at;
      pair.read = text(fact.info.share) || pair.read;
      pair.lines.push({ at: fact.at, from: "person", kind: fact.kind, text: fact.body, value: pair.answer, ...(pair.answer === "no" && pair.answeredBy === "harper" ? { kept: true as const } : {}), ...(pair.answer === "no" && isTurnDown(fact.info.reason) ? { reason: fact.info.reason } : {}) });
    } else if (fact.kind === "decided") {
      pair.decision = fact.info.decision === "meet" ? "meet" : "pass";
      pair.decidedAt = fact.at;
      pair.decidedBy = fact.actorId;
      pair.lines.push({ at: fact.at, from: "requester", kind: fact.kind, text: fact.body, value: pair.decision });
    } else if (fact.kind === "connected") {
      pair.connectedAt = fact.at;
      pair.lines.push({ at: fact.at, from: "harper", kind: fact.kind, text: "" });
    } else if (fact.kind === "introduced") {
      pair.introducedAt = fact.at;
      pair.introduction = fact.body;
      pair.lines.push({ at: fact.at, from: "harper", kind: fact.kind, text: fact.body });
    } else if (fact.kind === "meeting_set") {
      const from = fact.info.from === "person" ? "person" as const : "requester" as const;
      pair.meeting = { start: text(fact.info.start), end: text(fact.info.end), link: text(fact.info.link), uid: text(fact.info.uid), sequence: Number(fact.info.sequence) || 0, setAt: fact.at, from, mailed: [] };
      pair.meetingWoken = [];
      pair.lines.push({ at: fact.at, from, kind: fact.kind, text: "", meeting: { start: pair.meeting.start, end: pair.meeting.end, link: pair.meeting.link } });
    } else if (fact.kind === "meeting_cancelled") {
      pair.meeting = null;
      pair.meetingWoken = [];
      pair.lines.push({ at: fact.at, from: fact.info.from === "person" ? "person" : "requester", kind: fact.kind, text: "" });
    } else if (fact.kind === "meeting_invited") {
      if (pair.meeting && pair.meeting.start === text(fact.info.start)) pair.meeting.mailed = Array.isArray(fact.info.sent) ? fact.info.sent.map(String) : [];
    } else if (fact.kind === "meeting_woken") pair.meetingWoken.push([text(fact.info.what), text(fact.info.side)].join(":"));
    else if (fact.kind === "weighed") pair.weighedAt = fact.at;
    else if (fact.kind === "recommended") pair.recommendedAt ??= fact.at;
    // "introduced" is what "connected" was recorded as before 2026-12-22.
    else if (fact.kind === "looked_after") pair.lookedAfter.push([text(fact.info.what) === "introduced" ? "connected" : text(fact.info.what), text(fact.info.side)].filter(Boolean).join(":"));
    else if (fact.kind === "note") {
      pair.lines.push({ at: fact.at, from: fact.info.from === "person" ? "person" : "requester", kind: fact.kind, text: fact.body });
    }
  }
  return pairs;
}

export function foldRooms(facts: readonly Fact[]): Map<string, RoomState> {
  const rooms = new Map<string, RoomState>();
  for (const fact of facts) {
    if (!fact.roomId) continue;
    if (fact.kind === "room_made") {
      rooms.set(fact.roomId, {
        id: fact.roomId,
        slug: text(fact.info.slug),
        name: text(fact.info.name) || text(fact.info.slug),
        madeBy: fact.actorId ?? "",
        madeAt: fact.at,
        members: new Map(),
        roles: new Map(),
        invited: [],
        invites: new Map(),
      });
      continue;
    }
    const room = rooms.get(fact.roomId);
    if (!room) continue;
    const uninvite = (email: string) => {
      room.invited = room.invited.filter(item => item !== email);
      room.invites.delete(email);
    };
    if (fact.kind === "room_renamed") room.name = text(fact.info.name) || room.name;
    else if (fact.kind === "room_invited") {
      const email = text(fact.info.email);
      if (!email) continue;
      if (!room.invited.includes(email)) room.invited.push(email);
      room.invites.set(email, { role: isRoomRole(fact.info.role) ? fact.info.role : "admin", at: fact.at });
    } else if (fact.kind === "room_uninvited") uninvite(text(fact.info.email));
    else if (fact.kind === "room_joined" && fact.personId) {
      const email = text(fact.info.email);
      if (!room.members.has(fact.personId)) {
        room.members.set(fact.personId, fact.at);
        // Whoever made the room owns it; anyone else has the role their invitation carried.
        room.roles.set(fact.personId, fact.personId === room.madeBy ? "owner"
          : isRoomRole(fact.info.role) ? fact.info.role : room.invites.get(email)?.role ?? "admin");
      }
      if (email) uninvite(email);
    } else if (fact.kind === "room_left" && fact.personId) {
      room.members.delete(fact.personId);
      room.roles.delete(fact.personId);
    } else if (fact.kind === "room_role_set" && fact.personId && room.members.has(fact.personId) && isRoomRole(fact.info.role)) {
      room.roles.set(fact.personId, fact.info.role);
    }
  }
  return rooms;
}

/** What a role lets a member do in a room. `members`: decide who is in it. `write`: everything else that changes it. */
export const roomCan = (role: RoomRole | null | undefined) => ({
  members: role === "owner",
  write: role === "owner" || role === "admin",
});

/**
 * Whether the asking side may know of this person. For a full-time hire the desk sees everyone first, and the asker
 * knows of someone once they were recommended (or was already told of them, before the hire went to the desk).
 */
export const knownToAsker = (request: Pick<RequestState, "hiring">, pair: Pick<PairState, "answer" | "answeredAt" | "recommendedAt" | "decision">) =>
  !request.hiring || Boolean(pair.recommendedAt || pair.decision) || (pair.answer === "yes" && (pair.answeredAt ?? "9") < request.hiring.since);

/** They had said yes and took it back: the asking side had their name by then. */
export const tookBack = (pair: Pick<PairState, "answer" | "lines">) =>
  pair.answer === "no" && pair.lines.some(line => line.kind === "raised" || (line.kind === "answered" && line.value === "yes"));

/**
 * When the asking side closed the request after this person said yes and opened it again since: they were told it was
 * over, and nothing tells them it is not. Null otherwise.
 */
export const toldItClosed = (pair: Pick<PairState, "answer" | "answeredAt" | "connectedAt">, request: Pick<RequestState, "closedAt" | "lastClosedAt">) =>
  pair.answer === "yes" && !pair.connectedAt && !request.closedAt && request.lastClosedAt && pair.answeredAt && pair.answeredAt < request.lastClosedAt ? request.lastClosedAt : null;

/**
 * Where a pair stands, in the words each side's files and screens use.
 * The requester's side never learns whether a "no" came from the person or from their Harper.
 */
export function pairStage(pair: PairState, closed: boolean): "waiting_for_them" | "not_now" | "waiting_for_requester" | "passed" | "connected" | "closed" | "closed_after_yes" {
  if (pair.connectedAt) return "connected";
  if (pair.decision === "pass") return "passed";
  if (pair.answer === "no") return "not_now";
  if (closed) return pair.answer === "yes" ? "closed_after_yes" : "closed";
  return pair.answer === "yes" ? "waiting_for_requester" : "waiting_for_them";
}
