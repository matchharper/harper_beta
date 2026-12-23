/**
 * Requests and the people they reach: the rules of what may cross between two people, in one place.
 * A function here checks the boundary, appends the fact, and returns who has to be woken. It never talks to a model.
 * The tools (src/lib/career/harper/tools/connections.ts) and the screens' API routes both call these functions,
 * so a button and a sentence in chat do exactly the same thing.
 */
import { randomUUID } from "node:crypto";
import { ROOM_KINDS, foldPairs, foldRequests, foldRooms, knownToAsker, pairKey, roomCan, tookBack, type PairState, type RequestState } from "./state";
import { StoreConflict, homeKey, type ConnectionStore, type Home, type TurnDown } from "./types";

/** A refused action. The message is a plain fact that goes to the model or the screen as is. */
export class ConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectionError";
  }
}

/** Whose Harper has to hear about what just happened. The runtime turns each into an event (wake.ts). */
export type Wake = {
  personId: string;
  kind: "ask_received" | "hand_raised" | "answer_received" | "answer_withdrawn" | "decision_received" | "connected" | "note_received" | "request_closed" | "person_available" | "found_more" | "request_quiet" | "request_started"
    | "turned_down" | "still_waiting" | "after_connection" | "needs_answer"
    | "meeting_set" | "meeting_cancelled" | "before_meeting" | "after_meeting";
  requestId: string;
  /** The person on the other side, when the news is about one pair. */
  otherId: string | null;
};

export type RequestBundle = { request: RequestState; pairs: PairState[] };

// --- stored paths -------------------------------------------------------------

export const SHARE_FILE = "SHARE.md";
export const REQUEST_FILE = "REQUEST.md";
/** What was found for the asker (widerSearch.ts, hiringDesk.ts). */
export const FOUND_FILE = "SEARCH.md";
/** A full-time hire: what the desk still needs to know from the asker (hiringDesk.ts). */
export const QUESTIONS_FILE = "QUESTIONS.md";
/**
 * Harper's own note on a request, read and written only in runs without the asker: whom it considered and left out and
 * why, where it looked, what it means to do next. Each wake is a new run that remembers nothing of the last, and
 * what it did outside Harper is not for the asker's conversation, so it is kept from the runs that talk with them.
 */
export const LOOKING_FILE = "LOOKING.md";
export const requestFolder = (requestId: string) => `requests/${requestId}/`;
export const requestFile = (requestId: string, name: string) => `${requestFolder(requestId)}${name}`;
export const openPath = (requestId: string) => `open/${requestId}.md`;
export const matchingPath = (personId: string) => `people/${personId}/MATCHING.md`;

export const id8 = (id: string) => id.replace(/-/g, "").slice(0, 8).toLowerCase();
/** How a person is named before they said yes: a reference, never a name. */
export const personRef = (personId: string) => `p_${id8(personId)}`;
/**
 * The name a request has outside its own home (asks/, open/). Only its id: the folder name is the asking side's own
 * ("replace-cto-kim-quietly"), and it would reach people their SHARE.md says nothing of the sort to.
 */
export const outsideName = (request: Pick<RequestState, "id">) => `request-${id8(request.id)}`;

/** A folder name: letters and digits of any language, joined by hyphens. */
export function slugOf(value: string, max = 60) {
  return value.normalize("NFC").trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, max).replace(/-+$/g, "");
}

// --- reading -----------------------------------------------------------------

/** Several requests with their pairs, in the order of `ids`; ids that are not requests are left out. */
export async function loadRequests(store: ConnectionStore, ids: readonly string[]): Promise<RequestBundle[]> {
  if (!ids.length) return [];
  const facts = await store.facts({ requestId: ids });
  const requests = foldRequests(facts);
  const pairs = [...foldPairs(facts).values()];
  return ids.flatMap(id => {
    const request = requests.get(id);
    return request ? [{ request, pairs: pairs.filter(pair => pair.requestId === id) }] : [];
  });
}

export async function loadRequest(store: ConnectionStore, requestId: string): Promise<RequestBundle | null> {
  return (await loadRequests(store, [requestId]))[0] ?? null;
}

/** Ids of every request that is not closed, oldest first. Read from the facts that open and close a request only. */
export async function livingRequestIds(store: ConnectionStore): Promise<string[]> {
  const [made, closures] = await Promise.all([
    store.facts({ kinds: ["request_made"] }),
    store.facts({ kinds: ["request_closed", "request_reopened"] }),
  ]);
  const closed = new Set<string>();
  for (const fact of closures) {
    if (!fact.requestId) continue;
    if (fact.kind === "request_closed") closed.add(fact.requestId);
    else closed.delete(fact.requestId);
  }
  return made.flatMap(fact => (fact.requestId && !closed.has(fact.requestId) ? [fact.requestId] : []));
}

const DAY_MS = 86_400_000;
/** Days a living request may go with nothing happening before its asking side is woken to look at it. */
export const QUIET_AFTER_DAYS = 3;
/**
 * Days until the next look at a silence, by how many looks it has had. Nobody waits on the asking side: 3, 4, then 7
 * each time, so the looks fall on days 3, 7 and 14 of a silence (most answers to a first message come within five
 * days, and a week without a yes is when the asker is owed a word). Someone who said yes waits for its decision: 2,
 * then 3 each time (days 2, 5, 8), because a person is holding time open. Its side chose someone and others who said
 * yes still wait: the next day.
 */
const QUIET_WAITS = { none: [QUIET_AFTER_DAYS, 4, 7], yes: [2, 3, 3], after_choice: [1, 3, 3] } as const;
export type Waiting = keyof typeof QUIET_WAITS;
export const quietWaitDays = (looks: number, waiting: Waiting = "none") => QUIET_WAITS[waiting][Math.min(looks, 2)];

/** The people who said yes and wait for the asking side's decision, longest wait first. */
export const waitingForDecision = ({ request, pairs }: RequestBundle) =>
  pairs.filter(pair => knownToAsker(request, pair) && pair.answer === "yes" && !pair.decision && !pair.connectedAt)
    .sort((a, b) => Date.parse(a.answeredAt ?? a.startedAt) - Date.parse(b.answeredAt ?? b.startedAt));

/** Whether anyone waits for the asking side's decision, and whether it has meanwhile chosen to meet someone else. */
export function waitingOn(bundle: RequestBundle): Waiting {
  if (!waitingForDecision(bundle).length) return "none";
  return bundle.pairs.some(pair => pair.connectedAt) ? "after_choice" : "yes";
}

/**
 * Living requests on which nothing has happened for a while: nobody answered, decided, passed a note or changed
 * the request. Silence is an event too. Without it a request nobody answers is never looked at again, and people
 * who said yes wait for a decision that no one is reminded to make.
 *
 * The first look comes after the last thing that happened (a change to what they asked for counts), and each look
 * that changes nothing sets the next one (quietWaitDays). Asking more people is Harper's own move: the wait starts
 * again from it and the count of looks goes on (state.ts), so the wake of a request Harper keeps asking for still
 * says how long it has gone without a yes. What to do at each look, closing it included, is Harper's judgment.
 */
/**
 * When silence next brings a request back to its Harper, if nothing happens on it before. Null for one that is closed
 * or has not started: nobody looks at those by themselves.
 */
export function nextQuietLook(bundle: RequestBundle): string | null {
  const { request } = bundle;
  if (request.closedAt || request.lookingSince === null) return null;
  const moved = Math.max(Date.parse(request.movedAt), ...bundle.pairs.map(pair => (pair.meeting ? Date.parse(pair.meeting.end) : 0)));
  return new Date(Math.max(moved, Date.parse(request.lookedAt ?? request.movedAt)) + quietWaitDays(request.quietLooks, waitingOn(bundle)) * DAY_MS).toISOString();
}

export async function quietRequests(store: ConnectionStore, now: Date): Promise<Array<{ bundle: RequestBundle; days: number }>> {
  const due: Array<{ bundle: RequestBundle; days: number }> = [];
  for (const bundle of await loadRequests(store, await livingRequestIds(store))) {
    const { request } = bundle;
    if (request.closedAt) continue;
    const wait = quietWaitDays(request.quietLooks, waitingOn(bundle)) * DAY_MS;
    // A meeting is something that happens on the request. One that is ahead is not silence, and silence after one is
    // counted from its end: the two wakes around it (meetings.ts) look after it until then.
    const moved = Math.max(Date.parse(request.movedAt), ...bundle.pairs.map(pair => (pair.meeting ? Date.parse(pair.meeting.end) : 0)));
    if (now.getTime() - Math.max(moved, Date.parse(request.lookedAt ?? request.movedAt)) < wait) continue;
    const files = await Promise.all([REQUEST_FILE, SHARE_FILE].map(name => store.readFile(requestFile(request.id, name))));
    if (files.some(file => file && now.getTime() - Date.parse(file.updatedAt) < wait)) continue;
    if (request.hiring && !(await waitsForAsker(store, bundle))) continue;
    due.push({ bundle, days: Math.floor((now.getTime() - moved) / DAY_MS) });
  }
  return due;
}

/**
 * A full-time hire is looked for apart from the asker, for weeks, and that work wakes itself. Their silence is worth a
 * look only while something is theirs to say: someone to decide on, a question, people they were shown.
 */
async function waitsForAsker(store: ConnectionStore, { request, pairs }: RequestBundle): Promise<boolean> {
  if (pairs.some(pair => knownToAsker(request, pair) && pair.answer === "yes" && !pair.decision && !pair.connectedAt)) return true;
  const files = await Promise.all([FOUND_FILE, QUESTIONS_FILE].map(name => store.readFile(requestFile(request.id, name))));
  return files.some(file => file?.body.trim());
}

/**
 * Records that a quiet request's asking side is being woken, and returns the wake. Null when another scan
 * recorded the same look first: the key names the silence (when it began) and which look of it this is.
 */
export async function noticeQuiet(store: ConnectionStore, request: RequestState, days: number): Promise<Wake | null> {
  const fact = await store.addFact({
    kind: "quiet_noticed", requestId: request.id, info: { days }, key: `quiet:${request.id}:${request.movedAt}:${request.quietLooks}`,
  });
  return fact ? { personId: request.madeBy, kind: "request_quiet", requestId: request.id, otherId: null } : null;
}

/** The requests that belong to a person or a room, newest first. */
export async function requestsAt(store: ConnectionStore, home: Home): Promise<RequestBundle[]> {
  const made = home.kind === "room"
    ? await store.facts({ kinds: ["request_made"], roomId: home.id })
    : (await store.facts({ kinds: ["request_made"], actorId: home.id })).filter(fact => !fact.roomId);
  const ids = made.flatMap(fact => (fact.requestId ? [fact.requestId] : []));
  return (await loadRequests(store, ids)).reverse();
}

export async function findRequest(store: ConnectionStore, home: Home, slug: string): Promise<RequestBundle | null> {
  return (await requestsAt(store, home)).find(bundle => bundle.request.slug === slug) ?? null;
}

/** Other people's requests that reached this person (asked, or a hand they raised), newest first. */
export async function asksFor(store: ConnectionStore, personId: string): Promise<Array<{ request: RequestState; pair: PairState; others: boolean; choseAnotherAt: string | null }>> {
  const reached = await store.facts({ personId, kinds: ["asked", "raised"] });
  const ids = [...new Set(reached.flatMap(fact => (fact.requestId ? [fact.requestId] : [])))];
  return (await loadRequests(store, ids)).flatMap(bundle => {
    const pair = bundle.pairs.find(item => item.personId === personId);
    // Whether the request reached anyone else: the person asked is told that much, never who or how many.
    // That the asking side went ahead with someone else is where this person stands, whenever it happened: never with whom.
    const chosen = bundle.pairs.flatMap(item => (item.personId !== personId && item.connectedAt ? [item.connectedAt] : [])).sort().at(-1) ?? null;
    return pair ? [{ request: bundle.request, pair, others: bundle.pairs.some(item => item.personId !== personId), choseAnotherAt: chosen }] : [];
  }).reverse();
}

export type OpenRequest = { requestId: string; name: string; body: string; openedAt: string };

/** Requests open to anyone, newest first. The body is what the requester let everyone see (a copy of SHARE.md). */
export async function openRequests(store: ConnectionStore): Promise<OpenRequest[]> {
  const files = await store.listFiles("open/");
  return files.map(file => {
    const { name, body } = splitOpenFile(file.body);
    return { requestId: file.path.slice("open/".length, -".md".length), name, body, openedAt: file.updatedAt };
  }).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

/** open/<id>.md: the first line is the request's outside name, the rest is SHARE.md. */
const openFileBody = (request: RequestState, share: string) => `${outsideName(request)}\n${share}`;
function splitOpenFile(body: string) {
  const cut = body.indexOf("\n");
  return cut < 0 ? { name: body, body: "" } : { name: body.slice(0, cut), body: body.slice(cut + 1) };
}

/** Whether this person may act for the request: its owner, or a member of the room it belongs to who is not there only to read. */
export async function mayActFor(store: ConnectionStore, request: RequestState, personId: string): Promise<boolean> {
  if (request.home.kind === "person") return request.home.id === personId;
  const room = foldRooms(await store.facts({ roomId: request.home.id, kinds: ROOM_KINDS })).get(request.home.id);
  return roomCan(room?.roles.get(personId)).write;
}

/** Everyone on the asking side now: who made the request and, for a room's request, the room's members. */
export async function askingSide(store: ConnectionStore, request: Pick<RequestState, "madeBy" | "home">): Promise<string[]> {
  return [...new Set([request.madeBy, ...(request.home.kind === "room" ? await roomMembers(store, request.home.id) : [request.home.id])])];
}

export async function roomMembers(store: ConnectionStore, roomId: string): Promise<string[]> {
  const room = foldRooms(await store.facts({ roomId, kinds: ["room_made", "room_joined", "room_left"] })).get(roomId);
  return room ? [...room.members.keys()] : [];
}

// --- a request ---------------------------------------------------------------

/** Creates the request when its first file is written. The slug is taken once per home. */
export async function makeRequest(store: ConnectionStore, args: { home: Home; slug: string; actorId: string }): Promise<RequestState> {
  const slug = slugOf(args.slug);
  if (!slug) throw new ConnectionError("A request needs a folder name of letters or digits, for example requests/weekend-frontend-help/.");
  const requestId = randomUUID();
  const fact = await store.addFact({
    kind: "request_made",
    requestId,
    roomId: args.home.kind === "room" ? args.home.id : null,
    actorId: args.actorId,
    info: { slug },
    key: `request:${homeKey(args.home)}:${slug}`,
  });
  if (!fact) {
    const existing = await findRequest(store, args.home, slug);
    if (existing) return existing.request;
    throw new ConnectionError(`requests/${slug}/ could not be created.`);
  }
  return foldRequests([fact]).get(requestId)!;
}

async function shareOf(store: ConnectionStore, requestId: string) {
  const file = await store.readFile(requestFile(requestId, SHARE_FILE));
  return file && file.body.trim() ? file : null;
}

/** Keeps the copy that anyone can see equal to SHARE.md while the request is open. Call after SHARE.md changes. */
export async function syncOpenCopy(store: ConnectionStore, request: RequestState) {
  const path = openPath(request.id);
  const share = request.reach === "open" && !request.closedAt ? await shareOf(store, request.id) : null;
  const current = await store.readFile(path);
  if (!share) {
    if (current) await store.deleteFile(path);
    return;
  }
  const body = openFileBody(request, share.body);
  if (current?.body === body) return;
  try {
    await store.writeFile(path, body, current ? current.revision : null, null);
  } catch (error) {
    if (!(error instanceof StoreConflict)) throw error;
  }
}

/**
 * Opens a request to anyone on Harper, or narrows it back to the people Harper asks.
 * Opening shows SHARE.md to everyone, so it is the requester's decision: `byPerson` says they made it in this turn or click.
 */
export async function setReach(store: ConnectionStore, args: { requestId: string; reach: "open" | "asked"; actorId: string; byPerson: boolean }): Promise<RequestState> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  if (request.closedAt) throw new ConnectionError("That request is closed.");
  if (request.reach === args.reach) return request;
  if (args.reach === "open") {
    if (!args.byPerson) throw new ConnectionError("Opening a request shows it to anyone on Harper; the person who asked decides that. Ask them first.");
    if (!(await shareOf(store, request.id))) throw new ConnectionError(`Write requests/${request.slug}/${SHARE_FILE} first: it is what everyone will see.`);
  }
  await store.addFact({ kind: args.reach === "open" ? "request_opened" : "request_narrowed", requestId: request.id, actorId: args.actorId });
  const next = (await loadRequest(store, request.id))!.request;
  await syncOpenCopy(store, next);
  return next;
}

/** Closes a request. People who said yes and are still waiting are told. */
export async function closeRequest(store: ConnectionStore, args: { requestId: string; actorId: string; why: string; unanswered?: boolean }): Promise<{ request: RequestState; wakes: Wake[] }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  if (bundle.request.closedAt) return { request: bundle.request, wakes: [] };
  // Why it ended is theirs to say; that they did not answer is what happened, and the people who waited are owed that much.
  await store.addFact({ kind: "request_closed", requestId: args.requestId, actorId: args.actorId, body: args.why, ...(args.unanswered ? { info: { unanswered: true } } : {}) });
  const request = (await loadRequest(store, args.requestId))!.request;
  await syncOpenCopy(store, request);
  const waiting = bundle.pairs.filter(pair => pair.answer === "yes" && !pair.connectedAt && pair.decision !== "pass");
  return { request, wakes: waiting.map(pair => ({ personId: pair.personId, kind: "request_closed" as const, requestId: request.id, otherId: null })) };
}

/**
 * Reopens a closed request, known only to the people asked (state.ts). Looking again is the requester's decision:
 * `byPerson` says they made it in this turn or click.
 */
async function reopenRequest(store: ConnectionStore, args: { requestId: string; actorId: string; byPerson: boolean }): Promise<RequestState> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  if (!bundle.request.closedAt) return bundle.request;
  if (!args.byPerson) throw new ConnectionError("That request is closed, and looking again is the decision of the person who asked. Ask them first.");
  await store.addFact({ kind: "request_reopened", requestId: args.requestId, actorId: args.actorId });
  const request = (await loadRequest(store, args.requestId))!.request;
  await syncOpenCopy(store, request);
  return request;
}

/**
 * A full-time hire is a request whose asker agreed to what it costs (one share of the first year's pay, once someone
 * joins). From then on the headhunter's desk works it (hiringDesk.ts): looking for people starts here, and they are
 * written to with SHARE.md as it stands once there is one. Agreeing to a fee is theirs alone (`byPerson`).
 */
export async function agreeToHiring(store: ConnectionStore, args: { requestId: string; actorId: string; byPerson: boolean; company: string; terms: string }): Promise<RequestState> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  if (request.hiring) return request;
  if (request.closedAt) throw new ConnectionError("That request is closed.");
  if (!args.byPerson) throw new ConnectionError("Agreeing to the fee is the decision of the person who asked. Bring it to them; it is set once they said so themselves.");
  if (!(await store.readFile(requestFile(request.id, REQUEST_FILE)))?.body.trim()) throw new ConnectionError(`Write requests/${request.slug}/${REQUEST_FILE} first: the looking starts from it.`);
  await store.addFact({ kind: "fee_agreed", requestId: request.id, actorId: args.actorId, body: args.terms.trim(), info: { company: args.company.trim() }, key: `fee:${request.id}` });
  return (await loadRequest(store, request.id))!.request;
}

/**
 * The looking starts: Harper looks for people and asks them ("asked"), and with "open" anyone on Harper also sees
 * SHARE.md and can raise a hand. It starts in the turn or click where the person asked for it (`byPerson`): a request
 * is theirs, so one Harper drafted by itself stays a draft until they say they want it.
 *
 * Nothing waits for a second yes to the text. They read SHARE.md when Harper shows it, and what they change in it is
 * what people read from then on (Hojin, 2026-12-23: "확인은 그냥 받는 거고, 찾는 건 별도로 찾는 거고"). A state where
 * the search stood still until they confirmed the text held a hire up for a day while its Harper said it was going on.
 *
 * The looking is a run of its own (`request_started`), never part of the conversation where they said so: that run
 * reads the profiles of people who have agreed to nothing yet. When one turn did both, a third of the replies told
 * the asker about the person just asked ("moved from commerce PM to AI, runs a search LLM product"), whatever the
 * instructions said (46 recorded replies, 2026-12-22).
 *
 * Asked again while the looking goes on, it starts a new look only when REQUEST.md or SHARE.md changed since the last
 * one started: that is how a change in what they want reaches the looking. Everything that could refuse is checked
 * before anything changes, so a refusal leaves a closed request closed. Narrowing an open request starts nothing and
 * needs no word of theirs.
 */
export async function startLooking(store: ConnectionStore, args: {
  requestId: string; reach: "open" | "asked"; actorId: string; byPerson: boolean;
}): Promise<{ request: RequestState; wakes: Wake[] }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  const narrowing = !request.closedAt && request.reach === "open" && args.reach === "asked";
  if (narrowing || !args.byPerson)
    return { request: request.closedAt ? await reopenRequest(store, args) : await setReach(store, args), wakes: [] };
  const [share, asked] = await Promise.all([shareOf(store, request.id), store.readFile(requestFile(request.id, REQUEST_FILE))]);
  // Closed before there was a text: it opens again as the draft it was.
  if (!share && request.closedAt && args.reach === "asked") return { request: await reopenRequest(store, args), wakes: [] };
  if (!share) throw new ConnectionError(`Write requests/${request.slug}/${SHARE_FILE} first: it is the only text other people will read.`);
  const withNow = { request: asked?.revision ?? 0, share: share.revision };
  const same = request.lookedWith?.request === withNow.request && request.lookedWith.share === withNow.share;
  if (request.closedAt) await reopenRequest(store, args);
  const reached = await setReach(store, args);
  // Already looking with these very files: said again, it starts nothing more. A hire is looked for at the desk.
  if (!request.closedAt && request.lookingSince && (same || request.hiring)) return { request: reached, wakes: [] };
  await store.addFact({ kind: "looking_started", requestId: request.id, actorId: args.actorId, info: withNow });
  return {
    request: (await loadRequest(store, request.id))!.request,
    wakes: request.hiring ? [] : [{ personId: request.madeBy, kind: "request_started", requestId: request.id, otherId: null }],
  };
}

/**
 * SHARE.md as it stands: the only text people are told of a request. Refuses when there is none, and for a request
 * the person never asked for: nobody is written to in their name for something Harper drafted by itself.
 */
export async function shareToTell(store: ConnectionStore, request: RequestState) {
  const share = await shareOf(store, request.id);
  if (!share) throw new ConnectionError(`Write requests/${request.slug}/${SHARE_FILE} first: it is the only text the people you ask will be told.`);
  if (!request.lookingSince)
    throw new ConnectionError(`requests/${request.slug}/ is a draft of yours: the person it is for has not asked for it. Offer it to them; set_request with asking, in the turn where they say they want it, starts the looking.`);
  return share;
}

// --- a request and one person ------------------------------------------------

export type AskOutcome = { personId: string; asked: boolean; why?: string };

/**
 * Harper asks people, on the requester's behalf, whether they would be interested.
 * Only SHARE.md and the reason reach each person's Harper.
 *
 * Boundaries checked here:
 * - SHARE.md exists and the request is one its person asked for (shareToTell). What goes out is SHARE.md as it stands.
 * - `mayReach` (the caller's check of each person: connections on, profile sharing not turned off).
 * - Never the requester, never a member of the request's room, never the same person twice.
 */
export async function askPeople(store: ConnectionStore, args: {
  requestId: string;
  actorId: string;
  /** `more`: what else their Harper may tell them when they ask, for a full-time hire. */
  /** `named`: the asking side gave this person's name or address itself, so it knows from the start who was written to. */
  people: ReadonlyArray<{ personId: string; why: string; more?: string; named?: boolean; about?: string; link?: string }>;
  mayReach: (personId: string) => Promise<string | null>;
}): Promise<{ request: RequestState; outcomes: AskOutcome[]; wakes: Wake[] }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  if (request.closedAt) throw new ConnectionError("That request is closed.");
  const share = await shareToTell(store, request);
  const insiders = new Set(await askingSide(store, request));
  const reached = new Set(bundle.pairs.map(pair => pair.personId));
  const outcomes: AskOutcome[] = [];
  const wakes: Wake[] = [];
  for (const { personId, why, more, named, about, link } of args.people) {
    if (insiders.has(personId)) outcomes.push({ personId, asked: false, why: "they are on the asking side of this request" });
    else if (reached.has(personId)) outcomes.push({ personId, asked: false, why: "this request already reached them" });
    else {
      const refusal = await args.mayReach(personId);
      if (refusal) {
        outcomes.push({ personId, asked: false, why: refusal });
        continue;
      }
      const fact = await store.addFact({
        kind: "asked", requestId: request.id, personId, actorId: args.actorId, body: why.trim(), info: { share: share.body, ...(more?.trim() ? { more: more.trim() } : {}), ...(named ? { named: true } : {}), ...(about?.trim() ? { about: about.trim() } : {}), ...(link?.trim() ? { link: link.trim() } : {}) },
        key: `reach:${pairKey(request.id, personId)}`,
      });
      if (!fact) outcomes.push({ personId, asked: false, why: "this request already reached them" });
      else {
        reached.add(personId);
        outcomes.push({ personId, asked: true });
        wakes.push({ personId, kind: "ask_received", requestId: request.id, otherId: null });
      }
    }
  }
  return { request, outcomes, wakes };
}

/**
 * The asked person's answer, or a hand raised on an open request.
 * "yes" gives their name and profile to the asking side, so only the person says it (`by: "person"`).
 * Their Harper may say "no" for them when the request is clearly not worth their time. `note` is then the reason and
 * stays on their side: sent along, it read as words of theirs ("I take no outside work"), which they had never said
 * (2026-12-22).
 */
export async function answerAsk(store: ConnectionStore, args: {
  requestId: string;
  personId: string;
  answer: "yes" | "no";
  by: "person" | "harper";
  note: string;
  /** With their own no: why, in one tap. Only their side sees it, and their Harper is woken to learn from it. */
  reason?: TurnDown;
}): Promise<{ request: RequestState; pair: PairState; wakes: Wake[] }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  const reason = args.answer === "no" && args.by === "person" ? args.reason : undefined;
  let pair = bundle.pairs.find(item => item.personId === args.personId) ?? null;
  if (args.answer === "yes" && args.by !== "person")
    throw new ConnectionError("Saying yes gives this person's name and profile to the people asking. Only the person decides that: bring it to them and answer once they say so.");
  if (request.closedAt) throw new ConnectionError("That request was closed; there is nothing left to answer.");
  const requester = request.madeBy;
  // What the answer was given to: the asking side can change SHARE.md afterwards.
  const share = (await shareOf(store, request.id))?.body ?? "";
  if (!pair) {
    // Nobody asked them: they can only step forward on an open request.
    if (request.reach !== "open") throw new ConnectionError("That request does not exist.");
    if (args.answer !== "yes") throw new ConnectionError("There is nothing to decline: nobody asked this person about that request.");
    if ((await askingSide(store, request)).includes(args.personId)) throw new ConnectionError("This is their own request.");
    const fact = await store.addFact({
      kind: "raised", requestId: request.id, personId: args.personId, actorId: args.personId, body: args.note.trim(), info: { share },
      key: `reach:${pairKey(request.id, args.personId)}`,
    });
    // Harper asked them at the same moment: their hand is then the answer to that.
    if (!fact) return answerAsk(store, args);
    const next = (await loadRequest(store, request.id))!;
    pair = next.pairs.find(item => item.personId === args.personId)!;
    return { request, pair, wakes: [{ personId: requester, kind: "hand_raised", requestId: request.id, otherId: args.personId }] };
  }
  if (pair.connectedAt) throw new ConnectionError("They are already connected on this request.");
  if (pair.decision === "pass") throw new ConnectionError("The asking side already decided not to go ahead with this one.");
  if (pair.answer === args.answer) return { request, pair, wakes: [] };
  if (pair.answer === "yes" && args.by !== "person")
    throw new ConnectionError("They said yes to this themselves. Taking it back is their decision too: ask them first.");
  await store.addFact({
    kind: "answered", requestId: request.id, personId: args.personId, actorId: args.personId,
    body: args.note.trim(), info: { answer: args.answer, by: args.by, share, ...(reason ? { reason } : {}) },
  });
  const next = (await loadRequest(store, request.id))!;
  pair = next.pairs.find(item => item.personId === args.personId)!;
  // A yes always reaches the requester, and so does taking it back: they may be about to decide on it. A no reaches
  // them once nobody else is left to wait for, so their Harper looks further.
  const stillWaiting = next.pairs.some(item => item.answer === null);
  const wakes: Wake[] = tookBack(pair)
    ? [{ personId: requester, kind: "answer_withdrawn", requestId: request.id, otherId: args.personId }]
    // The desk of a full-time hire hears each answer (connectionWakes.ts).
    : args.answer === "yes" || !stillWaiting || request.hiring
      ? [{ personId: requester, kind: "answer_received", requestId: request.id, otherId: args.personId }]
      : [];
  if (reason) wakes.push({ personId: args.personId, kind: "turned_down", requestId: request.id, otherId: null });
  return { request, pair, wakes };
}

/**
 * The asked person's Harper has read the request for them and left it standing. Their page shows it from here on:
 * shown before, a request their Harper then turned down appeared and vanished.
 */
export async function markWeighed(store: ConnectionStore, args: { requestId: string; personId: string }): Promise<void> {
  const pair = (await loadRequest(store, args.requestId))?.pairs.find(item => item.personId === args.personId);
  if (!pair || pair.answer || pair.weighedAt) return;
  await store.addFact({ kind: "weighed", requestId: args.requestId, personId: args.personId, key: `weighed:${pairKey(args.requestId, args.personId)}` });
}

/** Days two people may be connected with no meeting set and nothing passed between them before each one's Harper is woken once to look. */
export const AFTER_CONNECTION_DAYS = 3;
/** Days a yes may wait for the asking side's decision before the one who said it hears where it stands. */
export const WAITING_WORD_DAYS = 5;
/** Days after the asking side chose to meet someone else that a person who had said yes may go on hearing nothing. */
export const PASSED_OVER_DAYS = 2;
/** Older than this, silence is history and nobody is woken for it. */
const LOOK_AFTER_WITHIN_DAYS = 30;

export type Look = { wake: Wake; what: "connected" | "waiting" | "passed_over"; side: "ask" | "request"; request: RequestState; pair: PairState };

/**
 * What nobody will bring up by itself and someone should look after, once each:
 * - Two people are connected, no meeting is set, and nothing passed between them since. Each has the other's address, so
 *   two who wrote to each other look here just like two who never did. Each side's Harper is woken; the asking side's is
 *   the member who decided to meet. An asker who closed the request since has said how it went. A meeting that is set
 *   has wakes of its own (meetings.ts), so it is left out here.
 * - Someone said yes and the asking side has not decided. The asking side is woken by silence (quietRequests); this is
 *   for the one who waits.
 * - Someone said yes, and the asking side has since chosen to meet another person without deciding on them. They are
 *   the one most likely to be forgotten: the asker has what they wanted. Their Harper is woken sooner, once.
 */
export async function neglectedPairs(store: ConnectionStore, now: Date): Promise<Look[]> {
  const ids = [...new Set((await store.facts({ kinds: ["connected", "raised", "answered"] })).flatMap(fact => (fact.requestId ? [fact.requestId] : [])))];
  const looks: Look[] = [];
  const daysSince = (at: string) => (now.getTime() - Date.parse(at)) / DAY_MS;
  for (const { request, pairs } of await loadRequests(store, ids)) {
    for (const pair of pairs) {
      const moved = pair.lines.at(-1)?.at ?? pair.startedAt;
      const still = (after: number) => daysSince(moved) >= after && daysSince(moved) < LOOK_AFTER_WITHIN_DAYS;
      const look = (what: Look["what"], side: Look["side"], wake: Wake) => {
        if (!pair.lookedAfter.includes(what === "connected" ? `${what}:${side}` : what)) looks.push({ wake, what, side, request, pair });
      };
      if (pair.connectedAt) {
        if (pair.meeting || !still(AFTER_CONNECTION_DAYS)) continue;
        look("connected", "ask", { personId: pair.personId, kind: "after_connection", requestId: request.id, otherId: null });
        if (!request.closedAt) look("connected", "request", { personId: pair.decidedBy ?? request.madeBy, kind: "after_connection", requestId: request.id, otherId: pair.personId });
      } else if (!request.closedAt && pair.answer === "yes" && !pair.decision && knownToAsker(request, pair)) {
        const waits: Wake = { personId: pair.personId, kind: "still_waiting", requestId: request.id, otherId: null };
        const chosen = choseSomeoneElse(pairs, pair);
        if (chosen && daysSince(chosen) >= PASSED_OVER_DAYS && daysSince(chosen) < LOOK_AFTER_WITHIN_DAYS) look("passed_over", "ask", waits);
        else if (still(WAITING_WORD_DAYS)) look("waiting", "ask", waits);
      }
    }
  }
  return looks;
}

/** When the asking side last chose to meet someone other than this person, after this person said yes; null when it has not. */
export function choseSomeoneElse(pairs: readonly PairState[], pair: PairState): string | null {
  const since = Date.parse(pair.answeredAt ?? pair.startedAt);
  const chosen = pairs.flatMap(other => (other.personId !== pair.personId && other.connectedAt && Date.parse(other.connectedAt) >= since ? [other.connectedAt] : []));
  return chosen.sort().at(-1) ?? null;
}

/** Records that a side is woken to look after this. False when another scan did it first. */
export async function noticeNeglect(store: ConnectionStore, look: Look): Promise<boolean> {
  const { request, pair, what, side } = look;
  return Boolean(await store.addFact({
    kind: "looked_after", requestId: request.id, personId: pair.personId, info: what === "connected" ? { what, side } : { what },
    key: `looked-after:${pairKey(request.id, pair.personId)}:${what}:${side}`,
  }));
}

/**
 * The asking side's decision about a person who said yes. "meet" connects the two: each side's Harper gets the
 * other's name and contact, and the asked person's Harper is woken with that. What happens next (a time to meet, a
 * word to each) is the two Harpers' own work. "pass" is told to the person, who is waiting for an answer.
 */
export async function answerPerson(store: ConnectionStore, args: {
  requestId: string;
  personId: string;
  decision: "meet" | "pass";
  actorId: string;
  /** The requester said so in this turn, or pressed the button. Either decision reaches someone who is waiting for it. */
  byPerson: boolean;
  note: string;
}): Promise<{ request: RequestState; pair: PairState; wakes: Wake[] }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle || !(await mayActFor(store, bundle.request, args.actorId))) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  const pair = bundle.pairs.find(item => item.personId === args.personId);
  if (!pair || pair.answer !== "yes" || !knownToAsker(request, pair)) throw new ConnectionError("That person has not said yes to this request.");
  if (pair.connectedAt) throw new ConnectionError("They are already connected on this request.");
  if (args.decision === "meet") {
    if (!args.byPerson) throw new ConnectionError("Connecting two people gives each the other's name and contact. The person who asked decides that: ask them first.");
  } else {
    if (!args.byPerson) throw new ConnectionError("Turning away someone who said yes is the decision of the person who asked. Ask them first.");
    if (pair.decision === "pass") return { request, pair, wakes: [] };
  }
  // Already decided to meet but not connected: the last step was cut off, and saying it again finishes it.
  if (pair.decision !== args.decision) await store.addFact({
    kind: "decided", requestId: request.id, personId: args.personId, actorId: args.actorId,
    body: args.note.trim(), info: { decision: args.decision },
  });
  const wakes: Wake[] = [];
  if (args.decision === "meet") {
    const connected = await store.addFact({ kind: "connected", requestId: request.id, personId: args.personId, actorId: args.actorId, key: `connected:${pairKey(request.id, args.personId)}` });
    // Another member of the room decided the same at the same moment, and that call connects them.
    if (!connected) throw new ConnectionError("They are already connected on this request.");
    wakes.push({ personId: args.personId, kind: "connected", requestId: request.id, otherId: request.madeBy });
    // The requester hears it from the turn or screen where they decided; another member's decision reaches the maker.
    if (args.actorId !== request.madeBy) wakes.push({ personId: request.madeBy, kind: "connected", requestId: request.id, otherId: args.personId });
  } else wakes.push({ personId: args.personId, kind: "decision_received", requestId: request.id, otherId: null });
  const next = (await loadRequest(store, request.id))!;
  return { request: next.request, pair: next.pairs.find(item => item.personId === args.personId)!, wakes };
}

/** A note reaches nobody once the person said not now or the asking side passed on them. */
export function notEnded(pair: PairState) {
  if (pair.answer === "no" || pair.decision === "pass") throw new ConnectionError("This one ended; a note would not reach anyone.");
}


/** Words passed to the other side of a pair: a question, an answer, news. They reach the other person's Harper. */
export async function passNote(store: ConnectionStore, args: {
  requestId: string;
  personId: string;
  from: "requester" | "person";
  actorId: string;
  note: string;
}): Promise<{ request: RequestState; pair: PairState; wakes: Wake[] }> {
  const bundle = await loadRequest(store, args.requestId);
  if (!bundle) throw new ConnectionError("That request does not exist.");
  const { request } = bundle;
  const allowed = args.from === "requester" ? await mayActFor(store, request, args.actorId) : args.actorId === args.personId;
  const pair = bundle.pairs.find(item => item.personId === args.personId);
  if (!allowed || !pair) throw new ConnectionError(args.from === "requester" ? "That request has not reached that person." : "That request does not exist.");
  if (!args.note.trim()) throw new ConnectionError("The note is empty.");
  notEnded(pair);
  if (request.closedAt && !pair.connectedAt) throw new ConnectionError("That request is closed.");
  await store.addFact({ kind: "note", requestId: request.id, personId: args.personId, actorId: args.actorId, body: args.note.trim(), info: { from: args.from } });
  const next = (await loadRequest(store, request.id))!;
  return {
    request,
    pair: next.pairs.find(item => item.personId === args.personId)!,
    wakes: [{ personId: args.from === "requester" ? args.personId : request.madeBy, kind: "note_received", requestId: request.id, otherId: args.from === "requester" ? null : args.personId }],
  };
}
