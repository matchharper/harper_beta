/**
 * Connections: people asking Harper for people, Harper asking people, and rooms shared by several people.
 * Everything Harper reads and writes here is a Markdown file; what crossed between two people is a fact in
 * one append-only ledger. README.md in this folder has the whole map.
 */

/**
 * Connections are not available in production builds yet: `connectionsOn` (store.ts) answers false there without
 * any I/O and the browser never asks for the screens' data, so nobody's prompt, tool list or screens change.
 * Turning the product on means changing this line after the migration is applied.
 */
export const CONNECTIONS_AVAILABLE = process.env.NODE_ENV !== "production";

/** A file as the store keeps it. `path` is the stored path (ids, not the names Harper sees). */
export type StoredFile = {
  path: string;
  body: string;
  revision: number;
  updatedAt: string;
  updatedBy: string | null;
};

/**
 * Every kind of fact. A fact is written only when something crossed a boundary between people
 * (or a request or room came to exist); what Harper thinks and plans stays in the files.
 */
export const FACT_KINDS = [
  // a request
  "request_made", // info.slug; actor made it; roomId when it belongs to a room
  "request_opened", // anyone on Harper may see SHARE.md and raise a hand
  "request_narrowed", // back to only the people Harper asks
  "request_closed", // body: why
  "request_reopened",
  "looking_started", // the requester asked for it, and Harper starts looking; info.request, info.share: the revisions it starts from
  "widened", // Harper also looks among people who are not members (widerSearch.ts); body: what it looks for
  "found_more", // that search wrote SEARCH.md for the asker
  "fee_agreed", // a full-time hire: they agreed to what it costs, and the headhunter's desk works it from here (hiringDesk.ts); info.company; body: what they agreed to
  "questions_left", // that desk wrote QUESTIONS.md for the asker's Harper
  "quiet_noticed", // nothing had happened on the request for info.days days, and its asking side was woken to look
  // a request and one person
  "asked", // Harper asked this person for the request; body: why they came to mind
  "raised", // the person raised a hand on an open request; body: their note
  "answered", // info.answer "yes" | "no"; info.by "person" | "harper"; info.reason: TURN_DOWNS, on a no; body: note
  "decided", // info.decision "meet" | "pass"; body: note
  "connected", // both said yes; contacts went to both sides
  "introduced", // before 2026-12-22 Harper sent the two one mail introducing them; kept so those records still read
  "meeting_set", // a time for the two to meet, with its Google Meet room; info.start, info.end, info.link, info.uid, info.sequence, info.from "requester" | "person". Set again, it is moved
  "meeting_cancelled", // info.from "requester" | "person"
  "meeting_invited", // the invitation mail of a meeting went out: info.start (which meeting), info.sent (ids of the people it was mailed to)
  "meeting_woken", // a side's Harper was woken for a meeting: info.what "before" | "after", info.side; key names the meeting's start, so a moved meeting wakes again
  "weighed", // the asked person's Harper has read the request for them and did not turn it down: their page shows it
  "recommended", // a full-time hire: the desk recommended this person to the asker, who may know of them from now on
  "looked_after", // nothing happened, and one side's Harper was woken to look: info.what "connected" | "waiting", info.side
  "note", // info.from "requester" | "person"; body: the words passed on
  // a room
  "room_made", // info.slug, info.name
  "room_renamed", // info.name
  "room_invited", // info.email, info.role: the role they join with
  "room_uninvited", // info.email: an invitation taken back before it was used
  "room_joined", // info.email, info.role: the invitation that let them in
  "room_left", // personId is no longer a member; actorId is the owner who took them out, when it was not themselves
  "room_role_set", // personId's role in the room from now on: info.role
  "room_told", // Harper posted news of a request in the room's conversation; key: the run that carried the news
] as const;
export type FactKind = (typeof FACT_KINDS)[number];

/**
 * What a member may do in a room, as in a company's workspace (src/lib/org/permissions.ts): an owner also decides who
 * is in it, an admin does everything else, a viewer only reads. Whoever made the room is its first owner.
 */
export const ROOM_ROLES = ["owner", "admin", "viewer"] as const;
export type RoomRole = (typeof ROOM_ROLES)[number];
export const isRoomRole = (value: unknown): value is RoomRole => typeof value === "string" && (ROOM_ROLES as readonly string[]).includes(value);

/** Why a person turned a request down, when they said it with one tap on the card. It stays on their own side. */
export const TURN_DOWNS = {
  busy: "they are too busy for now",
  topic: "it is not the kind of work they do or care about",
  terms: "the terms (time, pay, place) do not work for them",
  stop: "they want no more requests of this kind",
} as const;
export type TurnDown = keyof typeof TURN_DOWNS;
export const isTurnDown = (value: unknown): value is TurnDown => typeof value === "string" && Object.hasOwn(TURN_DOWNS, value);

export type Fact = {
  id: string;
  kind: FactKind;
  requestId: string | null;
  roomId: string | null;
  /** The person on the other side of a request, or the member a room fact is about. */
  personId: string | null;
  /** Whose run or click wrote it. Null when the server wrote it on its own. */
  actorId: string | null;
  body: string;
  info: Record<string, unknown>;
  /** Unique when set: the same key is recorded once (one ask per request and person). */
  key: string | null;
  at: string;
};

export type NewFact = Pick<Fact, "kind"> & Partial<Omit<Fact, "id" | "kind" | "at">>;

export type FactFilter = {
  requestId?: string | readonly string[];
  roomId?: string | readonly string[];
  personId?: string;
  actorId?: string;
  kinds?: readonly FactKind[];
};

export type RoomMessage = {
  id: string;
  roomId: string;
  /** The member who wrote it; null for Harper. */
  authorId: string | null;
  body: string;
  at: string;
};

/** Thrown when a file changed since the revision the caller holds, or exists when it had to be new. */
export class StoreConflict extends Error {
  constructor(public readonly path: string) {
    super(`${path} changed since it was read.`);
    this.name = "StoreConflict";
  }
}

/**
 * The only storage the connections code touches. Two implementations: Supabase tables (production) and a
 * folder of real files (local development), so local work never writes these to the production database.
 */
export interface ConnectionStore {
  readFile(path: string): Promise<StoredFile | null>;
  /** Files whose path starts with `prefix`, with their bodies, ordered by path. */
  listFiles(prefix: string): Promise<StoredFile[]>;
  /**
   * `expected` null creates the file and fails if it exists; a number replaces that revision and fails if the
   * file moved on. Both failures throw StoreConflict.
   */
  writeFile(path: string, body: string, expected: number | null, by: string | null): Promise<StoredFile>;
  /** With `expected`, only that revision goes: a file someone wrote to meanwhile stays and StoreConflict is thrown. */
  deleteFile(path: string, expected?: number): Promise<void>;
  /** Appends a fact. Returns null when a fact with the same key is already recorded. */
  addFact(fact: NewFact): Promise<Fact | null>;
  /** Facts matching every given field, oldest first. */
  facts(filter: FactFilter): Promise<Fact[]>;
  addRoomMessage(message: Pick<RoomMessage, "roomId" | "authorId" | "body">): Promise<RoomMessage>;
  /** A room's messages, oldest first; `after` returns only those later than that message id. */
  roomMessages(roomId: string, options?: { after?: string; limit?: number }): Promise<RoomMessage[]>;
}

/** Who a request or a file belongs to: one person, or a room. */
export type Home = { kind: "person"; id: string } | { kind: "room"; id: string };

export const homeKey = (home: Home) => (home.kind === "room" ? `room:${home.id}` : home.id);

/** `opportunity_discovery_run.trigger` of the background run that wakes a person's Harper after something crossed. */
export const CONNECTION_RUN_TRIGGER = "career_connection";

/** What such a run carries in `trigger_payload.connection`: the event text, fixed when the wake was made. */
export type ConnectionRunPayload = {
  kind: string;
  /**
   * "ask": the woken person is on the asked side. "request": on the asking side. "category": nothing crossed; the
   * run fills the person's own opportunities page (harper/categoryRuns.ts), and `requestId` is empty.
   */
  side: "ask" | "request" | "category";
  requestId: string;
  /** The category being filled; null is the page as a whole. */
  category?: { name: string | null };
  summary: string;
  facts: string[];
  refs: string[];
  /** The request is a full-time hire, which has its own skills (skills/hiring, skills/hiring-people). */
  hiring?: true;
  /** Set when the request lives in a room and the woken person is on its asking side. */
  room?: { id: string; slug: string; name: string };
  /** The person wrote what started this run (a category made on the page): see HarperEvent.theirWord. */
  theirWord?: boolean;
  /** Set by the run itself once Harper said the news in that room's conversation (connectionWakes.ts tellRoom). */
  toldRoom?: boolean;
};
